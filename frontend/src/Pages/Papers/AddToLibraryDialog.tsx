import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderPlus } from "lucide-react";
import { Dialog } from "@/Components/Dialog";
import { LibraryPicker } from "@/Components/LibraryPicker";
import { Button } from "@/Components/Ui";
import { api } from "@/Lib/Api/Client";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { defaultTargetLibrary } from "@/Lib/Libraries";
import type { LibrarySummary, PaperMetadata } from "@/Lib/Api/Types";

interface Outcome {
  added: number;
  already: number;
  failed: number;
  error: UiMessage | null;
}

/**
 * Tag the picked papers with one of the user's libraries (a tag, not a copy): the way to fill a library
 * from papers already in CiteMine. Papers it already holds are left as they are. Mounted while open.
 */
export function AddToLibraryDialog({
  papers,
  libraries,
  onClose,
  onAdded,
}: {
  papers: readonly PaperMetadata[];
  libraries: readonly LibrarySummary[];
  onClose: () => void;
  onAdded: () => void;
}) {
  const { t } = useTranslation();
  const [target, setTarget] = useState<string | null>(() => defaultTargetLibrary(libraries));
  const [progress, setProgress] = useState({ done: 0, count: 0 });
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const close = () => {
    if (!busy) onClose();
  };
  const add = async () => {
    if (target == null) return;
    const pending = papers.filter((paper) => !(paper.libraryIds ?? []).includes(target));
    setBusy(true);
    setProgress({ done: 0, count: pending.length });
    // One tag at a time: each is a local insert, and a failure is counted with its reason, not lost.
    const failures: unknown[] = [];
    for (const paper of pending) {
      await api.addPaperToLibrary(paper.paperId, target).catch((err: unknown) => failures.push(err));
      setProgress((value) => ({ ...value, done: value.done + 1 }));
    }
    setOutcome({
      added: pending.length - failures.length,
      already: papers.length - pending.length,
      failed: failures.length,
      error: failures.length > 0 ? readError(failures[0]) : null,
    });
    setBusy(false);
    onAdded();
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={t("papers.addToLibraryTitle", { count: papers.length })}
      footer={
        outcome != null ? (
          <Button onClick={close}>{t("papers.close")}</Button>
        ) : (
          <>
            <Button onClick={close} disabled={busy}>
              {t("papers.cancel")}
            </Button>
            <Button variant="primary" icon={FolderPlus} loading={busy} disabled={target == null} onClick={() => void add()}>
              {t("papers.addToLibrary")}
            </Button>
          </>
        )
      }
    >
      {libraries.length === 0 ? (
        <p className="text-muted">{t("papers.noUserLibraries")}</p>
      ) : (
        <LibraryPicker
          libraries={libraries}
          value={target}
          onChange={setTarget}
          disabled={busy || outcome != null}
          ariaLabel={t("papers.addToLibraryTarget")}
          icon={FolderPlus}
          className="w-full max-w-none"
        />
      )}
      {busy && <p className="text-xs text-muted">{t("papers.addingToLibrary", progress)}</p>}
      {outcome != null && (
        <div role="status" className="space-y-1 text-xs">
          {(outcome.added > 0 || outcome.already + outcome.failed === 0) && (
            <p className="text-ok">{t("papers.addedToLibrary", { count: outcome.added })}</p>
          )}
          {outcome.already > 0 && <p className="text-muted">{t("papers.alreadyInLibrary", { count: outcome.already })}</p>}
          {outcome.failed > 0 && (
            <p className="text-danger">
              {t("papers.addFailed", { count: outcome.failed, message: messageText(outcome.error ?? "") })}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
