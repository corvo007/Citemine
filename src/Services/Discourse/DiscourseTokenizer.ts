/**
 * src/Services/Discourse/DiscourseTokenizer.ts — Pure TypeScript WordPiece tokenizer
 * for PubMedBERT / Discourse Turbo model with discrete position & quintile tokens.
 */

import { readFileSync } from "node:fs";

export interface EncodedTokens {
  inputIds: number[];
  attentionMask: number[];
}

export class DiscourseTokenizer {
  private vocab: Map<string, number> = new Map();
  private unkId = 1;
  private clsId = 2;
  private sepId = 3;
  private padId = 0;
  private maxSeqLength = 128;

  constructor(tokenizerJsonPath: string) {
    const raw = JSON.parse(readFileSync(tokenizerJsonPath, "utf8"));
    const vocabObj = raw.model?.vocab ?? {};
    for (const [token, id] of Object.entries(vocabObj)) {
      this.vocab.set(token, id as number);
    }
    // Added tokens ([POS_00]..[POS_95], [Q1]..[Q5])
    if (Array.isArray(raw.added_tokens)) {
      for (const item of raw.added_tokens) {
        if (typeof item.content === "string" && typeof item.id === "number") {
          this.vocab.set(item.content, item.id);
        }
      }
    }
    if (this.vocab.has("[UNK]")) this.unkId = this.vocab.get("[UNK]")!;
    if (this.vocab.has("[CLS]")) this.clsId = this.vocab.get("[CLS]")!;
    if (this.vocab.has("[SEP]")) this.sepId = this.vocab.get("[SEP]")!;
    if (this.vocab.has("[PAD]")) this.padId = this.vocab.get("[PAD]")!;
  }

  /**
   * Tokenize a single text formatted as: `"[POS_XX] [QY] <sentence>"`
   * Emits tokens bounded by [CLS] and [SEP].
   */
  public encode(text: string, maxLength = this.maxSeqLength): EncodedTokens {
    const tokens: number[] = [this.clsId];

    // 1. Extract leading special tokens ([POS_XX], [QY]) if present
    let remainder = text.trim();
    const specialTokenMatch = remainder.match(/^(\[POS_\d{2}\])\s+(\[Q[1-5]\])\s*/);
    if (specialTokenMatch && specialTokenMatch[1] && specialTokenMatch[2]) {
      const posTok = specialTokenMatch[1];
      const qTok = specialTokenMatch[2];
      if (this.vocab.has(posTok)) tokens.push(this.vocab.get(posTok)!);
      if (this.vocab.has(qTok)) tokens.push(this.vocab.get(qTok)!);
      remainder = remainder.slice(specialTokenMatch[0].length);
    }

    // 2. Normalize remainder: lowercase, clean whitespace
    const normalized = remainder.toLowerCase();

    // 3. Word-level punctuation & whitespace splitting
    const words = this.basicTokenize(normalized);

    // 4. WordPiece subword breakdown
    for (const word of words) {
      if (tokens.length >= maxLength - 1) break;
      const subwords = this.wordPieceTokenize(word);
      for (const sw of subwords) {
        if (tokens.length >= maxLength - 1) break;
        tokens.push(sw);
      }
    }

    tokens.push(this.sepId);

    const attentionMask = new Array(tokens.length).fill(1);
    return { inputIds: tokens, attentionMask };
  }

  /**
   * Batch encode multiple formatted sentences with dynamic padding to the longest sequence in the batch.
   */
  public batchEncode(
    texts: string[],
    maxBatchLength = this.maxSeqLength,
  ): {
    inputIds: number[][];
    attentionMask: number[][];
    batchLength: number;
  } {
    const encodedList = texts.map((t) => this.encode(t, maxBatchLength));
    const maxLenInBatch = Math.max(1, ...encodedList.map((e) => e.inputIds.length));

    const inputIds: number[][] = [];
    const attentionMask: number[][] = [];

    for (const enc of encodedList) {
      const padLen = maxLenInBatch - enc.inputIds.length;
      inputIds.push([...enc.inputIds, ...new Array(padLen).fill(this.padId)]);
      attentionMask.push([...enc.attentionMask, ...new Array(padLen).fill(0)]);
    }

    return { inputIds, attentionMask, batchLength: maxLenInBatch };
  }

  private basicTokenize(text: string): string[] {
    // Split into alphanumeric clusters and punctuation characters
    const words: string[] = [];
    const rawTokens = text.split(/\s+/).filter((w) => w.length > 0);
    for (const raw of rawTokens) {
      // Split off leading/trailing punctuation while preserving intra-word hyphens/dots if feasible
      const parts = raw.match(/[\w]+|[^\s\w]/g);
      if (parts) words.push(...parts);
    }
    return words;
  }

  private wordPieceTokenize(word: string): number[] {
    if (word.length > 100) return [this.unkId];
    if (this.vocab.has(word)) return [this.vocab.get(word)!];

    const subwords: number[] = [];
    let start = 0;
    let isBad = false;

    while (start < word.length) {
      let end = word.length;
      let curSubstr: string | null = null;
      let curId: number | null = null;

      while (start < end) {
        let sub = word.slice(start, end);
        if (start > 0) sub = `##${sub}`;
        if (this.vocab.has(sub)) {
          curSubstr = sub;
          curId = this.vocab.get(sub)!;
          break;
        }
        end--;
      }

      if (curSubstr === null || curId === null) {
        isBad = true;
        break;
      }

      subwords.push(curId);
      start = end;
    }

    if (isBad) return [this.unkId];
    return subwords;
  }
}
