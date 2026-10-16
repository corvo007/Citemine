import assert from "node:assert/strict";
import { percentile, scoreRanking, pairedBootstrap } from "./es-benchmark-metrics";
import type { BenchHit, Qrel } from "./es-benchmark-types";

const hit = (id: string): BenchHit => ({
  objectId: id,
  viewId: id,
  workId: `work-${id}`,
  content: "",
  pageNum: 1,
  score: 0,
});
const label = (id: string, grade: number): Qrel => ({
  queryId: "q",
  objectId: id,
  grade,
  rationale: "Synthetic metric arithmetic fixture",
  assessor: "test",
});
const partial = scoreRanking(
  [hit("a"), hit("b"), hit("c")],
  [label("a", 2), label("b", 0), label("outside", 2)],
  ["work-a"],
  3,
);
assert.equal(partial.judgedCoverage, 2 / 3);
assert.equal(partial.judgedPrecision, 1 / 2);
assert.equal(partial.precisionAtKLower, 1 / 3);
assert.equal(partial.precisionAtKUpper, 2 / 3);
assert.equal(partial.pooledRecallAtK, 1 / 2);
assert.equal(partial.falseDiscoveryLower, 1 / 3);
assert.equal(partial.falseDiscoveryUpper, 2 / 3);
assert.equal(partial.knownItemRecallAtK, 1);
const marginal = scoreRanking([hit("a"), hit("b")], [label("a", 1), label("b", 2)], [], 2);
assert.equal(marginal.judgedPrecision, 1 / 2);
assert.equal(marginal.pooledMrrAtKUnjudgedZero, 1 / 2);
assert.ok(marginal.pooledNdcgAtKUnjudgedZero != null && marginal.pooledNdcgAtKUnjudgedZero < 1);
const duplicate = scoreRanking([hit("a"), hit("a"), hit("b")], [label("a", 2), label("b", 0)], [], 2);
assert.equal(duplicate.returned, 2);
assert.equal(duplicate.relevant, 1);
const missing = scoreRanking([hit("a")], [], [], 10);
assert.equal(missing.judgedPrecision, null);
assert.equal(missing.pooledRecallAtK, null);
assert.equal(missing.precisionAtKLower, 0);
assert.equal(missing.precisionAtKUpper, 0.1);
assert.equal(percentile([1, 2, 3, 4, 5], 0.5), 3);
assert.deepEqual(pairedBootstrap([0.1, 0.1, 0.1]).ci95, [0.10000000000000002, 0.10000000000000002]);
assert.equal(pairedBootstrap([]).n, 0);
console.log(
  "Metric tests passed: partial labels, duplicate objects, marginal evidence, empty qrels, known items, quantiles, paired resampling.",
);
