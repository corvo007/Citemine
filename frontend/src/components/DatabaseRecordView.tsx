import { useTranslation } from "react-i18next";

/** One field of a frozen database record: the providers store each field's value as JSON text. */
export interface RecordSection {
  id: string;
  title: string;
  text: string;
}

const MAX_DEPTH = 3;
const TABLE_MAX_COLUMNS = 8;
/** Rows (of a table or list) and items (of a primitive list) shown before "N more". */
const LIMITS = { compact: { rows: 5, items: 12 }, full: { rows: 25, items: 40 } };
/** Beyond this a value that cannot be laid out as text, list or table is offered as raw JSON. */
const RAW_THRESHOLD = 20000;

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type Mode = keyof typeof LIMITS;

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

function Text({ value }: { value: string }) {
  if (/^https?:\/\/\S+$/u.test(value)) {
    return (
      <a href={value} target="_blank" rel="noreferrer" className="break-all text-accent-ink underline">
        {value}
      </a>
    );
  }
  return <span className="whitespace-pre-line break-words">{collapseBlankLines(value)}</span>;
}

function Primitive({ value }: { value: string | number | boolean | null }) {
  if (value == null) return <span className="text-faint">—</span>;
  if (typeof value === "string") return <Text value={value} />;
  return <span className="font-mono tabular-nums">{String(value)}</span>;
}

function More({ count }: { count: number }) {
  const { t } = useTranslation();
  return count > 0 ? <span className="text-faint"> {t("dr.moreItems", { count })}</span> : null;
}

function Value({ value: raw, depth, mode }: { value: Json; depth: number; mode: Mode }) {
  const value = unwrap(raw);
  const limits = LIMITS[mode];
  if (isPrimitive(value)) return <Primitive value={value} />;
  if (isSectionList(value)) {
    return (
      <div className="space-y-2">
        {value.map((section, index) =>
          mode === "compact" ? (
            <details key={index}>
              <summary className="cursor-pointer font-medium text-ink">{section.title}</summary>
              <div className="mt-1 text-ink-2">
                <Text value={section.text} />
              </div>
            </details>
          ) : (
            <div key={index}>
              <div className="font-medium text-ink">{section.title}</div>
              <div className="text-ink-2">
                <Text value={section.text} />
              </div>
            </div>
          ),
        )}
      </div>
    );
  }
  if (depth >= MAX_DEPTH) {
    return <code className="break-all text-[11px] text-ink-2">{JSON.stringify(value).slice(0, 200)}</code>;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="text-faint">—</span>;
    if (value.every(isPrimitive)) {
      return (
        <span className="break-words">
          {value.slice(0, limits.items).map((item, index) => (
            <span key={index}>
              {index > 0 ? ", " : ""}
              <Primitive value={item} />
            </span>
          ))}
          <More count={value.length - limits.items} />
        </span>
      );
    }
    const rows = value.map(unwrap).filter(isRecord);
    const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    if (rows.length === value.length && columns.length <= TABLE_MAX_COLUMNS) {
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
                      <Value value={row[column] ?? null} depth={depth + 1} mode={mode} />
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
    return (
      <ol className="list-decimal space-y-1 pl-4">
        {value.slice(0, limits.rows).map((item, index) => (
          <li key={index}>
            <Value value={item} depth={depth + 1} mode={mode} />
          </li>
        ))}
        <More count={value.length - limits.rows} />
      </ol>
    );
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return <span className="text-faint">—</span>;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
      {entries.map(([key, item]) => (
        <div key={key} className="contents">
          <dt className="text-muted">{humanizeKey(key)}</dt>
          <dd className="min-w-0">
            <Value value={item} depth={depth + 1} mode={mode} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Values too large to lay out (PubChem atom tables) are offered as raw JSON instead of a wall of numbers. */
function isOversized(value: Json, text: string): boolean {
  if (text.length <= RAW_THRESHOLD) return false;
  if (isSectionList(value)) return false;
  if (Array.isArray(value) && value.length > 0 && value.map(unwrap).every(isRecord)) return false;
  return !isPrimitive(value);
}

function Section({ section, mode }: { section: RecordSection; mode: Mode }) {
  const { t } = useTranslation();
  const value = parseValue(section.text);
  return (
    <div className="contents">
      <dt className="text-muted">{humanizeKey(section.title)}</dt>
      <dd className="min-w-0 text-ink-2">
        {isOversized(value, section.text) ? (
          <details>
            <summary className="cursor-pointer text-ink">{t("dr.rawData", { count: section.text.length })}</summary>
            <pre className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap break-words text-[11px]">
              {JSON.stringify(value, null, 2)}
            </pre>
          </details>
        ) : (
          <Value value={value} depth={0} mode={mode} />
        )}
      </dd>
    </div>
  );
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
          <Section key={section.id} section={section} mode={mode} />
        ))}
      </dl>
      {rest.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-ink-2">{t("dr.moreFields", { count: rest.length })}</summary>
          <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            {rest.map((section) => (
              <Section key={section.id} section={section} mode={mode} />
            ))}
          </dl>
        </details>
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
