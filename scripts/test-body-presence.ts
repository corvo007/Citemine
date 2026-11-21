import assert from "node:assert/strict";
import { test } from "node:test";
import { assessBodyPresence } from "../src/Lib/FullText/BodyPresence";
import { ZERO_BBOX, type ContentRegion } from "../src/Types/Retrieval";

const MIN_ARTICLE_WORDS = 1000;

const region = (content: string, layoutLabel = "Text", caption: string | null = null): ContentRegion => ({
  content,
  layoutLabel,
  caption,
  type: "text",
  pageNum: 1,
  imagePath: null,
  bbox: ZERO_BBOX,
  lines: [],
});
const words = (n: number, prefix = "cell") => Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(" ");
const assess = (regions: ContentRegion[], abstract?: string) => assessBodyPresence(regions, MIN_ARTICLE_WORDS, abstract);

test("document word threshold has an inclusive boundary", () => {
  assert.equal(assess([region(words(MIN_ARTICLE_WORDS - 1))]).bodyPresent, false);
  assert.equal(assess([region(words(MIN_ARTICLE_WORDS))]).bodyPresent, true);
});
test("a zero threshold admits any body", () => {
  assert.equal(assessBodyPresence([region(words(3))], 0).bodyPresent, true);
});
test("unspaced Chinese prose counts by word, not by punctuation-delimited run", () => {
  const sentence =
    "硼中子俘获治疗是一种利用含硼药物在肿瘤细胞中选择性富集，再经超热中子照射产生高线性能量传递粒子的二元靶向放射治疗方法。";
  const result = assess(Array.from({ length: 40 }, (_, i) => region(`${i}${sentence}`)));
  assert.equal(result.bodyPresent, true);
  assert.ok(result.bodyWords > 1000, `expected word segments, got ${result.bodyWords}`);
});
test("long article mislabeled Abstract is counted, even when metadata repeats it", () => {
  const content = words(MIN_ARTICLE_WORDS);
  const result = assess([region(content, "Abstract", "Abstract")], content);
  assert.equal(result.bodyPresent, true);
  assert.equal(result.bodyWords, MIN_ARTICLE_WORDS);
  assert.equal(result.abstract, content);
});
test("short abstract plus a long bibliography does not satisfy the threshold", () => {
  const abstract = words(250);
  const result = assess([
    region(abstract, "Abstract"),
    region("References", "Section-header"),
    region(words(1500, "citation")),
    region(words(1500, "bibliography"), "Text", "References"),
  ]);
  assert.equal(result.bodyPresent, false);
  assert.equal(result.bodyWords, 250);
  assert.equal(result.abstract, abstract);
});
test("institutional login URLs cannot inflate the word count", () => {
  const url = `https://example.org/${words(2000).replaceAll(" ", "/")}`;
  const result = assess([region(`[Log in via an institution](${url}) [Institutional subscriptions](${url})`)]);
  assert.equal(result.bodyPresent, false);
  assert.equal(result.bodyWords, 7);
});
test("duplicate abstract copies cannot satisfy the word count", () => {
  const abstract = words(250);
  const result = assess(Array.from({ length: 8 }, () => region(abstract, "Abstract")));
  assert.equal(result.bodyWords, 250);
  assert.equal(result.bodyPresent, false);
});
test("word count aggregates across sections and does not require punctuation", () => {
  const result = assess([
    region("Abstract", "Section-header"),
    region(words(200), "Text", "Abstract"),
    region("Introduction", "Section-header"),
    region(words(400, "intro")),
    region("Results", "Section-header"),
    region(words(400, "result")),
  ]);
  assert.equal(result.bodyPresent, true);
  assert.equal(result.bodyWords, 1000);
});
test("large table or figure payloads are not mistaken for article prose", () => {
  const result = assess([
    region(words(250), "Abstract"),
    { ...region(words(2000)), type: "table" },
    { ...region(words(2000)), type: "image" },
  ]);
  assert.equal(result.bodyWords, 250);
  assert.equal(result.bodyPresent, false);
});
