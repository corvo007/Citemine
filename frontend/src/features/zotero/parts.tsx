import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { CheckCircle2, ChevronDown, CircleSlash, Loader2, X } from "lucide-react";
import { Badge, Button, IconButton, cn } from "@/components/ui";
import { messageText } from "@/lib/i18n/message";
import { formatProgressDetail, progressMessage } from "@/lib/progress";
import type { ZoteroCollectionsView, ZoteroStatusView } from "./hooks";
import { summarizeZoteroResult, type ZoteroTaskState } from "./task";

/** The collection value that stands for "no particular collection" (the whole library, or the library root). */
export const WHOLE_LIBRARY = "";
const UNCHOSEN = "__unchosen__";

export const ZOTERO_SETTINGS_PATH = "/settings?section=zotero";

function StatusLine({ ok, label, busy = false }: { ok: boolean; label: string; busy?: boolean }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", ok ? "bg-ok" : "bg-warn")} aria-hidden="true" />
      <span className={ok ? "text-ink-2" : "text-warn"}>{label}</span>
      {busy && <Loader2 size={11} className="animate-spin text-faint" />}
    </div>
  );
}

/**
 * Whether Zotero answers and, where writing is involved, the Debug Bridge, with what to do when not
 * and a link to the settings that hold the address and token.
 */
export function ZoteroStatusLines({
  view,
  bridge,
  foldHint = false,
}: {
  view: ZoteroStatusView;
  bridge: boolean;
  /** In a narrow column: the setup steps open on demand, the settings link stays in sight. */
  foldHint?: boolean;
}) {
  const { t } = useTranslation();
  const { status, checking, error } = view;
  if (status == null) {
    if (error != null) {
      return (
        <p role="alert" className="text-xs text-danger">
          {t("zotero.statusFailed", { message: messageText(error) })}
        </p>
      );
    }
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted">
        <Loader2 size={12} className="animate-spin" />
        {t("zotero.checking")}
      </p>
    );
  }
  const bridgeState = status.bridgeAvailable == null ? "noToken" : status.bridgeAvailable ? "ready" : "down";
  // Without Zotero running the bridge cannot answer either; the first hint covers both.
  const hint = !status.available
    ? t("zotero.notConnectedHint")
    : bridge && bridgeState !== "ready"
      ? t(bridgeState === "noToken" ? "zotero.bridgeNoTokenHint" : "zotero.bridgeDownHint")
      : null;
  const bridgeLabel = {
    ready: "zotero.bridgeReady",
    noToken: "zotero.bridgeNoToken",
    down: "zotero.bridgeDown",
  }[bridgeState];
  const settingsLink = (
    <Link to={ZOTERO_SETTINGS_PATH} className="font-medium text-accent-ink hover:underline">
      {t("zotero.openSettings")}
    </Link>
  );
  return (
    <div role="status" className="space-y-1 text-xs">
      <StatusLine
        ok={status.available}
        label={t(status.available ? "zotero.connected" : "zotero.notConnected")}
        busy={checking}
      />
      {bridge && <StatusLine ok={bridgeState === "ready"} label={t(bridgeLabel)} />}
      {hint != null &&
        (foldHint ? (
          <details className="text-muted">
            <summary className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
              <span className="underline decoration-dotted underline-offset-2 hover:text-ink">
                {t("zotero.howToFix")}
              </span>
              {settingsLink}
            </summary>
            <p className="mt-1 leading-5">{hint}</p>
          </details>
        ) : (
          <p className="leading-5 text-muted">
            {hint} {settingsLink}
          </p>
        ))}
    </div>
  );
}

/** Zotero's collections as its sidebar shows them; `value` null = not chosen yet. */
export function CollectionSelect({
  view,
  value,
  onChange,
  rootLabel,
  disabled = false,
}: {
  view: ZoteroCollectionsView;
  value: string | null;
  onChange: (key: string) => void;
  /** What the no-collection choice means here: the whole library to read, or the library root to write to. */
  rootLabel: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-ink-2">{t("zotero.collection")}</span>
      {/* Drawn like LibraryPicker beside it: a chip with its own chevron. */}
      <span className="relative block">
        <select
          value={value ?? UNCHOSEN}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          className="h-9 w-full cursor-pointer appearance-none truncate rounded-md border border-line bg-surface pl-2.5 pr-7 text-xs text-ink outline-none transition-colors hover:border-line-strong focus:border-accent disabled:cursor-not-allowed disabled:opacity-60"
        >
          {value == null && (
            <option value={UNCHOSEN} disabled>
              {t(view.loading ? "zotero.loadingCollections" : "zotero.chooseCollection")}
            </option>
          )}
          <option value={WHOLE_LIBRARY}>{rootLabel}</option>
          {view.collections.map((collection) => (
            <option key={collection.key} value={collection.key}>
              {`${"   ".repeat(collection.depth)}${collection.name} · ${collection.itemCount}`}
            </option>
          ))}
        </select>
        <ChevronDown size={12} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-faint" />
      </span>
      {view.error != null && (
        <span role="alert" className="mt-1 block text-xs text-danger">
          {t("zotero.collectionsFailed", { message: messageText(view.error) })}
        </span>
      )}
    </label>
  );
}

const RUNNING_KEYS = { import: "zotero.runningImport", sync: "zotero.runningSync", export: "zotero.runningExport" };
const DONE_KEYS = { import: "zotero.doneImport", sync: "zotero.doneSync", export: "zotero.doneExport" };

/**
 * The task's latest stage line, then a line per paper (the last `limit` updated, or all): what
 * happened to it first, so a narrow column cuts the title rather than the outcome.
 */
function ProgressLog({ state, limit }: { state: ZoteroTaskState; limit?: number }) {
  const papers = limit == null ? state.papers : state.papers.slice(-limit);
  const stage = state.stage == null ? "" : formatProgressDetail(state.stage);
  if (stage.length === 0 && papers.length === 0) return null;
  return (
    <div className="max-h-28 space-y-0.5 overflow-auto text-[11px] text-muted">
      {stage.length > 0 && (
        <div className="truncate" title={stage}>
          {stage}
        </div>
      )}
      {papers.map((line) => {
        const outcome = messageText(progressMessage(line.event));
        return (
          <div key={line.key} className="flex gap-1.5" title={`${line.title}: ${outcome}`}>
            <span className={cn("shrink-0", line.event.status === "failed" ? "text-danger" : "text-ink-2")}>
              {outcome}
            </span>
            <span className="min-w-0 truncate">{line.title}</span>
          </div>
        );
      })}
    </div>
  );
}

/** A Zotero task while it runs (its log, a stop button) and once it ends (its counts, or why it failed). */
export function ZoteroTaskReport({
  state,
  onCancel,
  onDismiss,
}: {
  state: ZoteroTaskState;
  onCancel: () => void;
  onDismiss?: () => void;
}) {
  const { t } = useTranslation();
  const summary = useMemo(() => (state.result == null ? null : summarizeZoteroResult(state.result)), [state.result]);

  if (state.running) {
    const label = state.resumed || state.action == null ? "zotero.resuming" : RUNNING_KEYS[state.action];
    return (
      <div className="space-y-1.5">
        <div className="flex items-center gap-2 text-xs text-ink-2">
          <Loader2 size={13} className="shrink-0 animate-spin text-accent" />
          <span className="min-w-0 flex-1 truncate">{t(label)}</span>
          <Button
            variant="ghost"
            size="xs"
            icon={X}
            disabled={state.taskId == null || state.cancelRequested}
            onClick={onCancel}
            className="text-danger"
          >
            {t(state.cancelRequested ? "zotero.stopping" : "zotero.stop")}
          </Button>
        </div>
        {state.cancelError != null && (
          <p role="alert" className="text-xs text-danger">
            {t("zotero.cancelFailed", { message: messageText(state.cancelError) })}
          </p>
        )}
        <ProgressLog state={state} limit={4} />
      </div>
    );
  }
  if (!state.done) return null;

  const dismiss = onDismiss != null && (
    <IconButton label={t("zotero.close")} icon={X} size="xs" onClick={onDismiss} className="ml-auto" />
  );
  if (state.failed) {
    return (
      <div role="alert" className="flex items-start gap-2 text-xs text-danger">
        <span className="min-w-0 flex-1">
          {t("zotero.failed", { message: messageText(state.error ?? { key: "zotero.unknownError" }) })}
        </span>
        {dismiss}
      </div>
    );
  }
  const title =
    state.result == null
      ? t(state.cancelRequested ? "zotero.stoppedEmpty" : "zotero.noResult")
      : t(state.cancelRequested ? "zotero.stopped" : DONE_KEYS[state.result.action]);
  return (
    <div role="status" className="space-y-1.5 rounded-md border border-line bg-surface-2 px-3 py-2 text-xs">
      <div className="flex items-center gap-1.5 font-medium text-ink">
        {state.cancelRequested ? (
          <CircleSlash size={13} className="shrink-0 text-muted" />
        ) : (
          <CheckCircle2 size={13} className="shrink-0 text-ok" />
        )}
        <span className="min-w-0 flex-1">{title}</span>
        {dismiss}
      </div>
      {summary != null && (
        <div className="flex flex-wrap gap-1">
          {summary.counts.map((item, index) => (
            <Badge key={index} tone={item.tone}>
              {messageText(item.text)}
            </Badge>
          ))}
        </div>
      )}
      {summary?.notes.map((note, index) => (
        <p key={index} className="leading-5 text-muted">
          {messageText(note)}
        </p>
      ))}
      {(state.stage != null || state.papers.length > 0) && (
        <details>
          <summary className="cursor-pointer text-[11px] text-faint hover:text-muted">{t("zotero.log")}</summary>
          <div className="mt-1">
            <ProgressLog state={state} />
          </div>
        </details>
      )}
    </div>
  );
}
