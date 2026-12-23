/**
 * What the discourse classifier is given for each sentence of a paper, built the way the training data was
 * (scripts/discourse-corpus.ts and discourse-export.ts for the rows, scripts/discourse-train-kaggle.py for
 * the token layout). Serving and training must agree item by item; the model directory's
 * tokenizer-fixture.jsonl is the check.
 */
import { splitSentencesWithOffsets } from "@/Lib/Discourse/Sentences";

/** How much of a neighbouring passage is searched for its closest sentence. */
const PREVIOUS_PASSAGE_TAIL = 600;
const NEXT_PASSAGE_HEAD = 400;

/** "Title > Heading > Sub: body" → ["Heading", "Sub"]; a view whose prefix is only the title has no heading. */
export function headingPathOf(content: string, body: string, title: string): string[] {
  if (!content.endsWith(body)) return [];
  let prefix = content.slice(0, content.length - body.length).replace(/:\s*$/u, "");
  if (title.length > 0 && prefix.startsWith(title)) prefix = prefix.slice(title.length);
  prefix = prefix.replace(/^\.?\s*>?\s*/u, "");
  return prefix.length === 0
    ? []
    : prefix
        .split(" > ")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
}

/** A text passage of a paper: its stored view text (with the "Title > Heading: " header) and the passage itself. */
export interface PassageText {
  viewId: string;
  content: string;
  body: string;
}

/** One sentence with the context the model reads beside it. Offsets are into the passage body. */
export interface SentenceRow {
  viewId: string;
  /** Position among the passage's sentences. */
  sentenceIdx: number;
  charStart: number;
  charEnd: number;
  text: string;
  heading: string;
  prev: string;
  next: string;
}

interface TrimmedSentence {
  text: string;
  charStart: number;
  charEnd: number;
}

function sentencesOf(body: string): TrimmedSentence[] {
  const out: TrimmedSentence[] = [];
  for (const span of splitSentencesWithOffsets(body)) {
    const text = span.text.trim();
    if (text.length === 0) continue;
    const charStart = span.charStart + (span.text.length - span.text.trimStart().length);
    out.push({ text, charStart, charEnd: charStart + text.length });
  }
  return out;
}

/**
 * The sentences of a paper's passages, in reading order. A passage's first sentence takes its previous
 * sentence from the end of the passage before it, and its last sentence its next one from the start of the
 * passage after it; a neighbour is read through a cut of its text, as the training corpus stored it.
 */
export function sentenceRows(passages: PassageText[], title: string): SentenceRow[] {
  const rows: SentenceRow[] = [];
  passages.forEach((passage, index) => {
    const sentences = sentencesOf(passage.body);
    if (sentences.length === 0) return;
    const heading = headingPathOf(passage.content, passage.body, title).join(" > ");
    const before = passages[index - 1]?.body.slice(-PREVIOUS_PASSAGE_TAIL);
    const after = passages[index + 1]?.body.slice(0, NEXT_PASSAGE_HEAD);
    const previousPassageEnd = before == null ? "" : (sentencesOf(before).at(-1)?.text ?? "");
    const nextPassageStart = after == null ? "" : (sentencesOf(after)[0]?.text ?? "");
    sentences.forEach((sentence, i) => {
      rows.push({
        viewId: passage.viewId,
        sentenceIdx: i,
        charStart: sentence.charStart,
        charEnd: sentence.charEnd,
        text: sentence.text,
        heading,
        prev: sentences[i - 1]?.text ?? previousPassageEnd,
        next: sentences[i + 1]?.text ?? nextPassageStart,
      });
    });
  });
  return rows;
}

export interface InputLayout {
  input: "context" | "single";
  maxTarget: number;
  maxHeading: number;
  maxContextPart: number;
}

export interface ModelInput {
  inputIds: number[];
  tokenTypeIds: number[];
}

/**
 * [CLS] sentence [SEP] heading [SEP] previous [SEP] next [SEP], each part cut at its own token limit; token
 * type 0 up to the first [SEP], 1 after it. An empty part contributes no token and keeps its separator.
 * `encode` returns a text's token ids without special tokens.
 */
export function assembleModelInput(
  row: Pick<SentenceRow, "text" | "heading" | "prev" | "next">,
  encode: (text: string) => number[],
  layout: InputLayout,
  special: { cls: number; sep: number },
): ModelInput {
  const first = [special.cls, ...encode(row.text).slice(0, layout.maxTarget), special.sep];
  const second =
    layout.input === "single"
      ? []
      : [
          ...encode(row.heading).slice(0, layout.maxHeading),
          special.sep,
          ...encode(row.prev).slice(0, layout.maxContextPart),
          special.sep,
          ...encode(row.next).slice(0, layout.maxContextPart),
          special.sep,
        ];
  return {
    inputIds: [...first, ...second],
    tokenTypeIds: [...first.map(() => 0), ...second.map(() => 1)],
  };
}
