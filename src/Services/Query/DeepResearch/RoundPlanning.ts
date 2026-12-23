/** Between DR rounds: the next round's tasks, the context researchers start from, and the writer's handoff. */

import { log } from "@/Lib/Logger";
import {
  MAX_RESEARCH_TASKS,
  researchTaskSchema,
  type ResearchStatus,
  type ResearchTask,
  type EvaluationResult,
  type WriterHandoff,
  type UnverifiedClaim,
} from "@/Types/DeepResearch";
import { getCorpusOverview } from "@/Services/Library/CorpusStats";
import type { DomainEvidenceStore } from "@/Services/Query/DeepResearch/DomainEvidenceStore";
import {
  formatVerificationTarget,
  normalizeWhitespace,
  groupVerificationWork,
  verificationWorkToClaim,
} from "@/Services/Query/DeepResearch/VerificationLedger";
import type { VerificationWork } from "@/Services/Query/DeepResearch/VerificationLedger";

/** Enforce the hard upper bound on research tasks per round so cost scales predictably. */
export function capResearchTasks(tasks: ResearchTask[], source: string): ResearchTask[] {
  if (tasks.length <= MAX_RESEARCH_TASKS) return tasks;
  log.warn(
    { module: "DR" },
    `${source} produced ${tasks.length} research tasks; truncating to MAX_RESEARCH_TASKS (${MAX_RESEARCH_TASKS})`,
  );
  return tasks.slice(0, MAX_RESEARCH_TASKS);
}

export function mergeNextRoundTasks(gapTasks: ResearchTask[], verificationWork: VerificationWork[]): ResearchTask[] {
  const workById = new Map(verificationWork.map((work) => [work.id, work]));
  const taskGroups: Array<{ tasks: ResearchTask[]; ids: Set<string> }> = [];

  for (const task of gapTasks) {
    const validIds = new Set((task.coversVerificationTargets ?? []).filter((id) => workById.has(id)));
    const matchedGroups = taskGroups.filter((group) => [...validIds].some((id) => group.ids.has(id)));
    const primary = matchedGroups[0];
    if (primary == null) {
      taskGroups.push({ tasks: [task], ids: validIds });
      continue;
    }
    primary.tasks.push(task);
    for (const id of validIds) primary.ids.add(id);
    for (const duplicate of matchedGroups.slice(1)) {
      primary.tasks.push(...duplicate.tasks);
      for (const id of duplicate.ids) primary.ids.add(id);
      taskGroups.splice(taskGroups.indexOf(duplicate), 1);
    }
  }

  const claimedTargets = new Set<string>();
  const mergedGapTasks = taskGroups.map((group) => {
    const ids = [...group.ids];
    for (const id of ids) claimedTargets.add(id);
    const exactQueries = ids.flatMap((id) => workById.get(id)?.queries ?? []);
    const taskQueries = group.tasks.flatMap((task) => task.searchQueries);
    const preferredDatabases = [...new Set(group.tasks.flatMap((task) => task.preferredDatabases ?? []))];
    const qualityTiers = group.tasks.map((task) => task.minQualityTier).filter((tier): tier is number => tier != null);
    return researchTaskSchema.parse({
      subQuestion: [...new Set(group.tasks.map((task) => task.subQuestion))].join(" / "),
      searchQueries: [...new Set([...exactQueries, ...taskQueries])],
      preferredDatabases: preferredDatabases.length > 0 ? preferredDatabases : undefined,
      minQualityTier: qualityTiers.length > 0 ? Math.max(...qualityTiers) : undefined,
      coversVerificationTargets: ids.length > 0 ? ids : undefined,
    });
  });

  const forcedBlockingTasks = verificationWork
    .filter((work) => work.blocking && !claimedTargets.has(work.id))
    .map((work) =>
      researchTaskSchema.parse({
        subQuestion: `Verify blocking source: ${formatVerificationTarget(work.target)}`,
        searchQueries: work.queries.length > 0 ? work.queries : work.claims,
        coversVerificationTargets: [work.id],
      }),
    );

  const blockingCoveredTasks = mergedGapTasks.filter((task) =>
    (task.coversVerificationTargets ?? []).some((id) => workById.get(id)?.blocking === true),
  );
  const otherTasks = mergedGapTasks.filter(
    (task) => !(task.coversVerificationTargets ?? []).some((id) => workById.get(id)?.blocking === true),
  );
  const ordered = [...blockingCoveredTasks, ...forcedBlockingTasks, ...otherTasks];
  const seen = new Set<string>();
  const deduped = ordered.filter((task) => {
    const targetIds = [...(task.coversVerificationTargets ?? [])].sort().join(",");
    const signature = `${targetIds}\n${normalizeWhitespace(task.subQuestion)}\n${task.searchQueries.map(normalizeWhitespace).join("\n")}`;
    if (seen.has(signature)) return false;
    seen.add(signature);
    return true;
  });
  return capResearchTasks(deduped, "RoundPlanning");
}

/** Build context for Round 2+ researchers: carry forward all findings + evaluator assessment. */
export function buildRoundContext(
  allStatuses: ResearchStatus[],
  evaluation: EvaluationResult,
  unresolvedClaims: UnverifiedClaim[],
): string {
  const parts: string[] = [];
  parts.push("## Previous Research Findings");
  for (const s of allStatuses) {
    parts.push(`- **${s.subQuestion}** (${s.papersIngested} papers ingested): ${s.summary}`);
  }
  if (evaluation.overallAssessment.length > 0) {
    parts.push(`\n## Evaluator Assessment\n${evaluation.overallAssessment}`);
  }
  if (evaluation.gaps.length > 0) {
    parts.push("\n## Identified Gaps");
    for (const g of evaluation.gaps) parts.push(`- ${g.subQuestion}: ${g.reason}`);
  }
  if (evaluation.conflicts.length > 0) {
    parts.push("\n## Conflicts Requiring Resolution");
    for (const c of evaluation.conflicts) parts.push(`- ${c.claim} (papers: ${c.papers.join(", ")})`);
  }
  if (unresolvedClaims.length > 0) {
    parts.push("\n## Source Verification Claims");
    for (const claim of unresolvedClaims) {
      const target = claim.target != null ? ` [${formatVerificationTarget(claim.target)}]` : "";
      const priority = claim.blocking === true ? "BLOCKING" : "non-blocking";
      parts.push(`- ${priority}${target}: ${claim.claim}`);
    }
  }
  return parts.join("\n");
}

/** Build handoff for Writer: pass raw free-text from agents, structured only for code-computed data. */
export function buildWriterHandoff(
  question: string,
  allStatuses: ResearchStatus[],
  evaluation: EvaluationResult,
  libraryId: string,
  domainEvidenceStore: DomainEvidenceStore,
  unresolvedClaims: UnverifiedClaim[],
  coordinatorHandoff?: string,
): WriterHandoff {
  const corpus = getCorpusOverview(libraryId);
  const years = Object.keys(corpus.byYear)
    .map(Number)
    .filter((y) => y > 0)
    .sort();

  return {
    question,
    ...(coordinatorHandoff != null && coordinatorHandoff.length > 0 ? { coordinatorHandoff } : {}),
    researchSummaries: allStatuses.map((s) => s.summary).filter((s) => s.length > 0),
    evaluatorAssessment: evaluation.overallAssessment ?? "",
    corpusOverview: {
      totalPapers: corpus.totalPapers,
      fullTextRate: corpus.totalPapers > 0 ? corpus.fullText / corpus.totalPapers : 0,
      yearRange: [years[0] ?? 0, years[years.length - 1] ?? 0],
      topJournals: corpus.topJournals.slice(0, 5).map((j) => j.journal),
    },
    domainEvidence: domainEvidenceStore.handoffIndex(),
    keyPaperIds: evaluation.keyPaperIds,
    verifiedClaims: evaluation.verifiedClaims,
    conflicts: evaluation.conflicts,
    unresolvedSourceClaims: groupVerificationWork(unresolvedClaims).map(verificationWorkToClaim),
  };
}
