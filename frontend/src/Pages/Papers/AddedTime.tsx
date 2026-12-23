import { useTranslation } from "react-i18next";
import { parseServerTime } from "@/Lib/Time";

/** SQLite timestamps are UTC; present them in the reader's local timezone. */
export function AddedTime({ value }: { value: string | null | undefined }) {
  const { t, i18n } = useTranslation();
  if (value === undefined) return null;
  const epoch = value == null ? NaN : parseServerTime(value);
  if (!Number.isFinite(epoch)) return <span>{t("papers.addedAtUnknown")}</span>;
  const date = new Date(epoch);
  return (
    <time dateTime={date.toISOString()} title={date.toLocaleString(i18n.language)}>
      {t("papers.addedAt", {
        time: date.toLocaleString(i18n.language, { dateStyle: "short", timeStyle: "short" }),
      })}
    </time>
  );
}
