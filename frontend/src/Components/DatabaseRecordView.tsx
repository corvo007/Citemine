import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ExpansionScope, LazyDetails } from "./LazyDetails";

/** One field of a frozen database record: the providers store each field's value as JSON text. */
export interface RecordSection {
  id: string;
  title: string;
  text: string;
}

const MAX_DEPTH = 3;
/** Rows and items shown before "N more", and how many columns a table may have before it becomes a list. */
const LIMITS = {
  compact: { rows: 5, items: 12, columns: 6 },
  full: { rows: 25, items: 40, columns: 8 },
};
const CELL_TEXT_CHARS = 120;

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type Mode = keyof typeof LIMITS;
/** A value inside a table cell has little room: nested rows fold, URLs shorten, objects go inline. */
type Place = "block" | "cell";

function parseValue(text: string): Json {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return text;
  }
}

/** "ema_product_number" → "Ema product number", "lastAnnotationUpdateDate" → "Last annotation update date". */
export function humanizeKey(key: string): string {
  const spaced = key
    .replace(/_/gu, " ")
    .replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .replace(/\s+/gu, " ")
    .trim();
  if (spaced.length === 0) return key;
  return /^[A-Z0-9 ]+$/u.test(spaced) ? spaced : spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Scraped text arrives with runs of blank lines; keep paragraph breaks, drop the rest. */
function collapseBlankLines(text: string): string {
  return text
    .replace(/[ \t]+\n/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

const isPrimitive = (value: Json): value is string | number | boolean | null =>
  value == null || typeof value !== "object";
const isRecord = (value: Json): value is { [key: string]: Json } =>
  value != null && typeof value === "object" && !Array.isArray(value);
const isUrl = (value: string): boolean => /^https?:\/\/\S+$/u.test(value);

/** Objects that are themselves sections ({title, text}) read as sub-sections, not as key/value pairs. */
function isSectionList(value: Json): value is Array<{ title: string; text: string }> {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => isRecord(item) && typeof item.title === "string" && typeof item.text === "string")
  );
}

/** UniProt-style wrappers ({ value, evidences }) read as the value they wrap. */
function unwrap(value: Json): Json {
  if (
    isRecord(value) &&
    "value" in value &&
    Object.keys(value).every((key) => key === "value" || key === "evidences")
  ) {
    return value.value ?? null;
  }
  return value;
}

function Link({ href, short }: { href: string; short: boolean }) {
  const { t } = useTranslation();
  let label = href;
  if (short) {
    try {
      label = new URL(href).hostname.replace(/^www\./u, "");
    } catch {
      label = t("dr.link");
    }
  }
  return (
    <a href={href} target="_blank" rel="noreferrer" title={href} className="break-all text-accent-ink underline">
      {label}
    </a>
  );
}

function Text({ value, place }: { value: string; place: Place }) {
  if (isUrl(value)) return <Link href={value} short={place === "cell"} />;
  const text = collapseBlankLines(value);
  if (place === "cell" && text.length > CELL_TEXT_CHARS) {
    return (
      <span title={text} className="break-words">
        {text.slice(0, CELL_TEXT_CHARS)}…
      </span>
    );
  }
  return <span className="whitespace-pre-line break-words">{text}</span>;
}

function Primitive({ value, place }: { value: string | number | boolean | null; place: Place }) {
  if (value == null) return <span className="text-faint">—</span>;
  if (typeof value === "string") return <Text value={value} place={place} />;
  return <span className="font-mono tabular-nums">{String(value)}</span>;
}

function More({ count }: { count: number }) {
  const { t } = useTranslation();
  return count > 0 ? <span className="text-faint"> {t("dr.moreItems", { count })}</span> : null;
}

/** "Name: SEMAGLUTIDE · Strength: 1MG/0.5ML": an object where a table cell has no room for a list. */
function InlinePairs({ record, mode }: { record: { [key: string]: Json }; mode: Mode }) {
  const entries = Object.entries(record).filter(([, item]) => item != null);
  return (
    <span className="break-words">
      {entries.slice(0, 4).map(([key, item], index) => (
        <ExpansionScope key={key} id={key}>
          <span>
            {index > 0 ? " · " : ""}
            <span className="text-muted">{humanizeKey(key)}: </span>
            {isPrimitive(unwrap(item)) ? (
              <Primitive value={unwrap(item) as string | number | boolean | null} place="cell" />
            ) : (
              <Value value={item} depth={MAX_DEPTH} mode={mode} place="cell" />
            )}
          </span>
        </ExpansionScope>
      ))}
      <More count={entries.length - 4} />
    </span>
  );
}

function RecordTable({
  rows,
  columns,
  depth,
  mode,
}: {
  rows: Array<{ [key: string]: Json }>;
  columns: string[];
  depth: number;
  mode: Mode;
}) {
  const limits = LIMITS[mode];
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[11px]">
        <thead>
          <tr className="border-b border-line-strong text-left text-muted">
            {columns.map((column) => (
              <th key={column} className="py-1 pr-3 font-medium">
                {humanizeKey(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, limits.rows).map((row, index) => (
            <tr key={index} className="border-b border-line align-top">
              {columns.map((column) => (
                <td key={column} className="py-1 pr-3">
                  <ExpansionScope id={`${index}/${column}`}>
                    <Value value={row[column] ?? null} depth={depth + 1} mode={mode} place="cell" />
                  </ExpansionScope>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <More count={rows.length - limits.rows} />
    </div>
  );
}

function Value({ value: raw, depth, mode, place }: { value: Json; depth: number; mode: Mode; place: Place }) {
  const { t } = useTranslation();
  const value = unwrap(raw);
  const limits = LIMITS[mode];
  if (isPrimitive(value)) return <Primitive value={value} place={place} />;
  if (isSectionList(value)) {
    return (
      <div className="space-y-2">
        {value.map((section, index) =>
          mode === "compact" || place === "cell" ? (
            <LazyDetails
              key={index}
              id={`section-${index}`}
              summary={<span className="font-medium text-ink">{section.title}</span>}
            >
              {() => (
                <div className="mt-1 text-ink-2">
                  <Text value={section.text} place="block" />
                </div>
              )}
            </LazyDetails>
          ) : (
            <div key={index}>
              <div className="font-medium text-ink">{section.title}</div>
              <div className="text-ink-2">
                <Text value={section.text} place="block" />
              </div>
            </div>
          ),
        )}
      </div>
    );
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="text-faint">—</span>;
    if (value.every(isPrimitive)) {
      const shown = place === "cell" ? Math.min(limits.items, 6) : limits.items;
      return (
        <span className="break-words">
          {value.slice(0, shown).map((item, index) => (
            <span key={index}>
              {index > 0 ? ", " : ""}
              <Primitive value={item} place={place} />
            </span>
          ))}
          <More count={value.length - shown} />
        </span>
      );
    }
    const rows = value.map(unwrap).filter(isRecord);
    const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    const tabular = rows.length === value.length && columns.length <= limits.columns;
    // Rows inside a cell fold to their count: a table in a table cell has no room to read.
    if (place === "cell" || depth >= MAX_DEPTH) {
      return (
        <LazyDetails
          id="items"
          summary={<span className="text-ink">{t("dr.itemCount", { count: value.length })}</span>}
        >
          {() => (
            <ol className="mt-1 list-decimal space-y-1 pl-4">
              {value.slice(0, limits.rows).map((item, index) => (
                <li key={index}>
                  <ExpansionScope id={String(index)}>
                    {isRecord(unwrap(item)) ? (
                      <InlinePairs record={unwrap(item) as { [key: string]: Json }} mode={mode} />
                    ) : (
                      <Value value={item} depth={depth + 1} mode={mode} place="cell" />
                    )}
                  </ExpansionScope>
                </li>
              ))}
              <More count={value.length - limits.rows} />
            </ol>
          )}
        </LazyDetails>
      );
    }
    if (tabular) return <RecordTable rows={rows} columns={columns} depth={depth} mode={mode} />;
    return (
      <ol className="list-decimal space-y-1 pl-4">
        {value.slice(0, limits.rows).map((item, index) => (
          <li key={index}>
            <ExpansionScope id={String(index)}>
              <Value value={item} depth={depth + 1} mode={mode} place={place} />
            </ExpansionScope>
          </li>
        ))}
        <More count={value.length - limits.rows} />
      </ol>
    );
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return <span className="text-faint">—</span>;
  if (place === "cell" || depth >= MAX_DEPTH) return <InlinePairs record={value} mode={mode} />;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
      {entries.map(([key, item]) => (
        <ExpansionScope key={key} id={key}>
          <div className="contents">
            <dt className="text-muted">{humanizeKey(key)}</dt>
            <dd className="min-w-0">
              <Value value={item} depth={depth + 1} mode={mode} place={place} />
            </dd>
          </div>
        </ExpansionScope>
      ))}
    </dl>
  );
}

/** A field this long (PubChem's compound record, EUCTR protocol sections) starts folded; it stays formatted inside. */
const FOLD_THRESHOLD = { compact: 2500, full: 12000 };

function Section({ section, mode }: { section: RecordSection; mode: Mode }) {
  const { t } = useTranslation();
  const folded = section.text.length > FOLD_THRESHOLD[mode];
  return (
    <div className="contents">
      <dt className="text-muted">{humanizeKey(section.title)}</dt>
      <dd className="min-w-0 text-ink-2">
        {folded ? (
          <LazyDetails
            id="field"
            summary={<span className="text-ink">{t("dr.foldedField", { count: section.text.length })}</span>}
          >
            {() => (
              <div className="mt-1.5">
                <SectionValue text={section.text} mode={mode} />
              </div>
            )}
          </LazyDetails>
        ) : (
          <SectionValue text={section.text} mode={mode} />
        )}
      </dd>
    </div>
  );
}

function SectionValue({ text, mode }: { text: string; mode: Mode }) {
  const value = useMemo(() => parseValue(text), [text]);
  return <Value value={value} depth={0} mode={mode} place="block" />;
}

/**
 * A frozen database record (EMA, UniProt, Drugs@FDA, CTIS, …) as labelled fields: strings read
 * as text, lists as lists, rows as tables, nested objects as indented pairs. `compact` shows the
 * leading fields with short tables and folds the rest, for the cards under a report.
 */
export function DatabaseRecordView({ sections, compact = false }: { sections: RecordSection[]; compact?: boolean }) {
  const { t } = useTranslation();
  const mode: Mode = compact ? "compact" : "full";
  const limit = compact ? 8 : sections.length;
  const shown = sections.slice(0, limit);
  const rest = sections.slice(limit);
  return (
    <div className="text-xs">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
        {shown.map((section) => (
          <ExpansionScope key={section.id} id={section.id}>
            <Section section={section} mode={mode} />
          </ExpansionScope>
        ))}
      </dl>
      {rest.length > 0 && (
        <LazyDetails
          id="more-fields"
          className="mt-2"
          summary={<span className="text-ink-2">{t("dr.moreFields", { count: rest.length })}</span>}
        >
          {() => (
            <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
              {rest.map((section) => (
                <ExpansionScope key={section.id} id={section.id}>
                  <Section section={section} mode={mode} />
                </ExpansionScope>
              ))}
            </dl>
          )}
        </LazyDetails>
      )}
    </div>
  );
}

/** The sections of a frozen record from untyped event data. */
export function readRecordSections(value: unknown): RecordSection[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): RecordSection[] => {
    if (item == null || typeof item !== "object") return [];
    const section = item as Record<string, unknown>;
    return typeof section.title === "string" && typeof section.text === "string"
      ? [{ id: typeof section.id === "string" ? section.id : section.title, title: section.title, text: section.text }]
      : [];
  });
}
