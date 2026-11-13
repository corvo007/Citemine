/**
 * src/Lib/Retrieval/RoleScoreCalibrator.ts — Bayesian Intent-Role Soft Prior
 * Calibration for scientific passage reranking.
 *
 * Implements Stage 3 calibration:
 * S_final = S_rerank + clamp(beta * tau_q^T W_compat r_p, -delta_max, +delta_max)
 *
 * Guaranteed anti-drift:
 * 1. Absolute margin clamping (|Delta| <= 1.0 log-odds) prevents irrelevant candidates from leapfrogging.
 * 2. Unambiguous query intent requirement (fallback to GENERAL leaves scores unchanged).
 * 3. Bitmask-aware multi-label reinforcement.
 */

import type { CandidateEvidence } from "@/Types/Query";
import { DISCOURSE_BITMASK } from "@/Types/Discourse";
import { log } from "@/Lib/Logger";

export type QueryRoleIntent = "PROTOCOL" | "EMPIRICAL_DATA" | "GAP_LIMITATION" | "MECHANISM_BKG" | "GENERAL";

export interface IntentDetectionResult {
  intent: QueryRoleIntent;
  confidence: number;
  matchedPattern?: string;
}

const INTENT_PATTERNS: Array<{
  intent: QueryRoleIntent;
  patterns: RegExp[];
  confidence: number;
}> = [
  {
    intent: "GAP_LIMITATION",
    patterns: [
      /\b(limitation|limitations|bottleneck|bottlenecks|drawback|drawbacks|challenge|challenges|unsolved|unknown|knowledge gap|controversy|controversial|discrepancy|conflicting|disadvantage|pitfall)\b/i,
      /(局限|瓶颈|挑战|未解|空白|争议|矛盾|缺陷|分歧|毒性问题|副作用|尚未解决|争议焦点)/,
    ],
    confidence: 1.0,
  },
  {
    intent: "PROTOCOL",
    patterns: [
      /\b(protocol|assay|procedure|synthesis|methods?|preparation|how to|reaction conditions?|buffer|formulation|recipe|step-by-step|experimental setup)\b/i,
      /(协议|流程|步骤|配方|制备|合成方法|测定方法|实验步骤|如何操作|反应条件|配制)/,
    ],
    confidence: 0.9,
  },
  {
    intent: "EMPIRICAL_DATA",
    patterns: [
      /\b(ic50|kd|ki|ec50|affinity|yield|percentage|%|concentration|dose|dosing|potency|fold-change|inhibition rate|survival rate|clearance rate|measured values?|quantification)\b/i,
      /(数值|产率|亲和力|半衰期|百分比|浓度|剂量|抑制率|存活率|清除率|定量|测定值|实验数据)/,
    ],
    confidence: 0.9,
  },
  {
    intent: "MECHANISM_BKG",
    patterns: [
      /\b(mechanism|pathway|signaling cascade|how does|why does|biological function|molecular role|interact with|bind to|inhibit|activate)\b/i,
      /(分子机制|信号通路|级联|为何|如何发挥作用|生物学功能|相互作用机制|结合模式|机理)/,
    ],
    confidence: 0.8,
  },
];

export function detectQueryIntent(question: string): IntentDetectionResult {
  for (const item of INTENT_PATTERNS) {
    for (const pat of item.patterns) {
      if (pat.test(question)) {
        return {
          intent: item.intent,
          confidence: item.confidence,
          matchedPattern: pat.source,
        };
      }
    }
  }
  return { intent: "GENERAL", confidence: 0 };
}

/**
 * Computes raw logit delta according to compatibility matrix W_compat
 */
function computeCompatibilityDelta(
  intent: QueryRoleIntent,
  dominantRole: string | null | undefined,
  mask: number | null | undefined,
): number {
  if (intent === "GENERAL") return 0;

  let delta = 0;
  const role = dominantRole ?? "";
  const m = mask ?? 0;

  switch (intent) {
    case "PROTOCOL":
      if (role === "METHODS_PROTOCOL") delta += 1.2;
      else if (role === "METHODS_DESIGN" || role === "METHODS_ANALYSIS") delta += 0.8;
      else if (role === "RESULTS_DATA") delta += 0.2;
      else if (role === "INTRO_BACKGROUND" || role === "ABS_BACKGROUND" || role === "OTHER_META") delta -= 0.4;

      if ((m & (DISCOURSE_BITMASK.METHODS_PROTOCOL ?? 0)) !== 0 && role !== "METHODS_PROTOCOL") {
        delta += 0.3;
      }
      break;

    case "EMPIRICAL_DATA":
      if (role === "RESULTS_DATA" || role === "RESULTS_FINDING" || role === "ABS_RESULTS") delta += 1.2;
      else if (role === "METHODS_PROTOCOL") delta += 0.1;
      else if (role === "INTRO_BACKGROUND" || role === "ABS_BACKGROUND") delta -= 0.3;

      if ((m & (DISCOURSE_BITMASK.RESULTS_DATA ?? 0)) !== 0 && role !== "RESULTS_DATA") {
        delta += 0.3;
      }
      break;

    case "GAP_LIMITATION":
      if (role === "INTRO_GAP" || role === "DISC_LIMITATION") delta += 1.5;
      else if (role === "INTRO_OBJECTIVE" || role === "DISC_FUTURE") delta += 0.8;
      else if (role === "DISC_SYNTHESIS") delta += 0.4;
      else if (role === "METHODS_PROTOCOL" || role === "METHODS_DESIGN") delta -= 0.5;

      if (
        (m & ((DISCOURSE_BITMASK.INTRO_GAP ?? 0) | (DISCOURSE_BITMASK.DISC_LIMITATION ?? 0))) !== 0 &&
        role !== "INTRO_GAP" &&
        role !== "DISC_LIMITATION"
      ) {
        delta += 0.4;
      }
      break;

    case "MECHANISM_BKG":
      if (role === "DISC_SYNTHESIS" || role === "ABS_CONCLUSION" || role === "RESULTS_FINDING") delta += 0.8;
      else if (role === "INTRO_BACKGROUND" || role === "ABS_BACKGROUND") delta += 0.4;
      else if (role === "METHODS_PROTOCOL") delta -= 0.3;
      break;
  }

  return delta;
}

export interface CalibrationOptions {
  beta?: number; // Scaling hyperparameter, default 0.5
  deltaMax?: number; // Clamping bound, default 1.0 log-odds
}

/**
 * Calibrates reranked candidates with Bayesian discourse soft priors.
 * Mutates candidate.rerankScore and returns re-sorted candidates.
 */
export function calibrateRerankScores(
  question: string,
  candidates: CandidateEvidence[],
  options?: CalibrationOptions,
): CandidateEvidence[] {
  if (candidates.length === 0) return candidates;

  const { intent, confidence } = detectQueryIntent(question);
  if (intent === "GENERAL" || confidence <= 0) {
    return candidates;
  }

  const beta = options?.beta ?? 0.5;
  const deltaMax = options?.deltaMax ?? 1.0;

  let calibratedCount = 0;

  for (const c of candidates) {
    if (c.rerankScore == null) continue;

    const rawDelta = computeCompatibilityDelta(intent, c.dominantRole, c.discourseMask);
    if (rawDelta === 0) continue;

    // S_final = S_rerank + clamp(beta * rawDelta * confidence, -deltaMax, +deltaMax)
    const delta = Math.max(-deltaMax, Math.min(deltaMax, beta * rawDelta * confidence));
    c.rerankScore = Number((c.rerankScore + delta).toFixed(4));
    calibratedCount++;
  }

  if (calibratedCount > 0) {
    log.debug(
      { module: "Discourse", intent, confidence, calibratedCount },
      "Rerank scores calibrated with discourse soft prior",
    );
    // Stable re-sort by rerankScore descending
    candidates.sort((a, b) => (b.rerankScore ?? -Infinity) - (a.rerankScore ?? -Infinity));
  }

  return candidates;
}
