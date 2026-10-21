import assert from "node:assert/strict";
import { test } from "node:test";
import { extractHtmlContent } from "../src/Providers/FullText/HtmlContentExtractor";

const words = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(" ");
const section = (title: string, text: string) =>
  `<section data-title="${title}"><h2>${title}</h2><p>${text}</p></section>`;
const article = (body: string) =>
  `<html><head><title>Publisher article fixture</title></head><body><article><h1>Publisher article fixture</h1><div class="c-article-body">${body}</div></article></body></html>`;
const url = "https://www.nature.com/articles/test";
const MIN_ARTICLE_WORDS = 1000;
const backMatter =
  section("References", words(2500, "citation")) +
  section("Rights and permissions", words(800, "rights")) +
  section("Author information", words(800, "author"));

for (const selector of ["div.c-article-body", undefined]) {
  test(`paywalled abstract plus long back matter is rejected (${selector ?? "generic"})`, async () => {
    const html = article(
      section("Abstract", words(250, "abstract")) +
        `<div class="c-article-access-provider">Access options: subscribe or log in</div>` +
        backMatter,
    );
    assert.equal(await extractHtmlContent(html, url, MIN_ARTICLE_WORDS, selector), null);
  });
}

test("real body and methods survive cleanup; references and access text do not inflate extracted content", async () => {
  const html = article(
    section("Abstract", words(250, "abstract")) +
      section("Main", words(800, "finding")) +
      section("Methods", words(800, "experiment")) +
      backMatter,
  );
  const result = await extractHtmlContent(html, url, MIN_ARTICLE_WORDS, "div.c-article-body");
  assert.ok(result);
  assert.ok(result.sections.some((s) => s.heading === "Methods"));
  assert.match(result.markdown, /experiment799/);
  assert.doesNotMatch(result.markdown, /citation2499|rights799|author799/);
});

test("a long section mislabeled Abstract still passes the shared 1000-word gate", async () => {
  const result = await extractHtmlContent(
    article(section("Abstract", words(1200, "body"))),
    url,
    MIN_ARTICLE_WORDS,
    "div.c-article-body",
  );
  assert.ok(result);
  assert.match(result.markdown, /body1199/);
});
