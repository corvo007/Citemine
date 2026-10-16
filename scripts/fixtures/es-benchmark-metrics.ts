import type { BenchHit, Qrel } from "./es-benchmark-types";

export function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Missing value violates a benchmark invariant");
  return value;
}

export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index),
    upper = Math.ceil(index);
  return required(sorted[lower]) + (required(sorted[upper]) - required(sorted[lower])) * (index - lower);
}

export function scoreRanking(hits: BenchHit[], qrels: Qrel[], knownWorkIds: string[], k: number) {
  const unique = [...new Map(hits.map((hit) => [hit.objectId, hit])).values()].slice(0, k);
  const labels = new Map(qrels.map((qrel) => [qrel.objectId, qrel.grade]));
  const grades = unique.map((hit) => labels.get(hit.objectId));
  const judged = grades.filter((grade) => grade !== undefined).length;
  const relevant = grades.filter((grade) => grade === 2).length;
  const marginal = grades.filter((grade) => grade === 1).length;
  const irrelevant = grades.filter((grade) => grade === 0).length;
  const unjudged = unique.length - judged;
  const relevantPool = qrels.filter((qrel) => qrel.grade === 2).length;
  const discount = (grade: number, index: number) => (2 ** grade - 1) / Math.log2(index + 2);
  const dcg = grades.reduce<number>((sum, grade, index) => sum + discount(grade ?? 0, index), 0);
  const ideal = [...labels.values()]
    .sort((a, b) => b - a)
    .slice(0, k)
    .reduce((sum, grade, index) => sum + discount(grade, index), 0);
  const firstRelevant = grades.findIndex((grade) => grade === 2);
  const known = new Set(knownWorkIds);
  const foundKnown = new Set(unique.filter((hit) => known.has(hit.workId)).map((hit) => hit.workId));
  const firstKnown = unique.findIndex((hit) => known.has(hit.workId));
  return {
    k,
    returned: unique.length,
    judged,
    relevant,
    marginal,
    irrelevant,
    unjudged,
    judgedCoverage: unique.length > 0 ? judged / unique.length : null,
    judgedPrecision: judged > 0 ? relevant / judged : null,
    judgedFalseDiscovery: judged > 0 ? (irrelevant + marginal) / judged : null,
    precisionAtKLower: relevant / k,
    precisionAtKUpper: (relevant + unjudged) / k,
    falseDiscoveryLower: unique.length > 0 ? (irrelevant + marginal) / unique.length : null,
    falseDiscoveryUpper: unique.length > 0 ? (irrelevant + marginal + unjudged) / unique.length : null,
    pooledRecallAtK: relevantPool > 0 ? relevant / relevantPool : null,
    pooledNdcgAtKUnjudgedZero: ideal > 0 ? dcg / ideal : null,
    pooledMrrAtKUnjudgedZero: relevantPool > 0 ? (firstRelevant < 0 ? 0 : 1 / (firstRelevant + 1)) : null,
    knownItemRecallAtK: known.size > 0 ? foundKnown.size / known.size : null,
    knownItemMrrAtK: known.size > 0 ? (firstKnown < 0 ? 0 : 1 / (firstKnown + 1)) : null,
  };
}

export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function shuffle<T>(values: T[], random: () => number): T[] {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [required(result[j]), required(result[i])];
  }
  return result;
}

export function mean(values: number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function pairedBootstrap(differences: number[], seed = 20261016, samples = 2000) {
  if (differences.length === 0) return { n: 0, meanDifference: null, ci95: [null, null] };
  const random = seededRandom(seed);
  const resampled: number[] = [];
  for (let sample = 0; sample < samples; sample++) {
    let total = 0;
    for (let i = 0; i < differences.length; i++)
      total += required(differences[Math.floor(random() * differences.length)]);
    resampled.push(total / differences.length);
  }
  return {
    n: differences.length,
    meanDifference: mean(differences),
    ci95: [percentile(resampled, 0.025), percentile(resampled, 0.975)],
  };
}
