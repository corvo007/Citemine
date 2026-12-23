import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { FolderPlus, Loader2, Pencil, Trash2 } from "lucide-react";
import { Dialog } from "@/Components/Dialog";
import { Button, PanelHeading } from "@/Components/Ui";
import { api } from "@/Lib/Api/Client";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import type { LibrarySummary } from "@/Lib/Api/Types";
import type { LibraryDeletionImpact } from "@/Types/Library";

type Open =
  | { kind: "create" }
  | { kind: "rename"; library: LibrarySummary }
  | { kind: "delete"; library: LibrarySummary };

/**
 * The sidebar section that chooses which library the list shows (the picker, passed as children) and
 * creates, renames and deletes the user's own libraries. Rename and delete act on the chosen library;
 * a Deep Research run's library is not managed here, and the default library cannot be deleted.
 */
export function LibrarySection({
  current,
  children,
  onCreated,
  onChanged,
  onDeleted,
}: {
  /** The chosen library when it is one of the user's; null for every library or a run's. */
  current: LibrarySummary | null;
  children: ReactNode;
  onCreated: (id: string) => void;
  onChanged: () => void;
  onDeleted: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);
  return (
    <div className="space-y-2.5 border-t border-line p-4">
      <PanelHeading
        trailing={
          <Button size="xs" icon={FolderPlus} onClick={() => setOpen({ kind: "create" })}>
            {t("papers.newLibrary")}
          </Button>
        }
      >
        {t("papers.librarySection")}
      </PanelHeading>
      {children}
      {current != null && (
        <div className="grid grid-cols-2 gap-2">
          <Button size="xs" icon={Pencil} onClick={() => setOpen({ kind: "rename", library: current })}>
            {t("papers.renameLibrary")}
          </Button>
          {current.id !== "default" && (
            <Button
              size="xs"
              variant="danger"
              icon={Trash2}
              onClick={() => setOpen({ kind: "delete", library: current })}
            >
              {t("papers.deleteLibrary")}
            </Button>
          )}
        </div>
      )}
      {open?.kind === "create" && (
        <NameDialog
          title={t("papers.newLibrary")}
          submitLabel={t("papers.create")}
          withDescription
          onClose={close}
          onSubmit={async (name, description) => {
            const created = await api.createLibrary(name, description);
            onCreated(created.id);
          }}
        />
      )}
      {open?.kind === "rename" && (
        <NameDialog
          title={t("papers.renameLibrary")}
          submitLabel={t("papers.save")}
          initial={open.library.displayName}
          onClose={close}
          onSubmit={async (name) => {
            await api.renameLibrary(open.library.id, name);
            onChanged();
          }}
        />
      )}
      {open?.kind === "delete" && (
        <DeleteDialog library={open.library} onClose={close} onDeleted={() => onDeleted(open.library.id)} />
      )}
    </div>
  );
}

const FIELD =
  "w-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm text-ink outline-none placeholder:text-faint focus:border-accent";

/** A library's name (and, when created, its description): the name may not be blank, as the API checks too. */
function NameDialog({
  title,
  submitLabel,
  initial = "",
  withDescription = false,
  onClose,
  onSubmit,
}: {
  title: string;
  submitLabel: string;
  initial?: string;
  withDescription?: boolean;
  onClose: () => void;
  onSubmit: (name: string, description: string | undefined) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);
  const trimmed = name.trim();
  const ready = trimmed.length > 0 && trimmed !== initial.trim() && !busy;
  const submit = () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    const note = description.trim();
    onSubmit(trimmed, note.length > 0 ? note : undefined)
      .then(onClose)
      .catch((err: unknown) => setError(readError(err)))
      .finally(() => setBusy(false));
  };
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={title}
      footer={
        <>
          <Button onClick={onClose}>{t("papers.cancel")}</Button>
          <Button variant="primary" loading={busy} disabled={!ready} onClick={submit}>
            {submitLabel}
          </Button>
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-ink-2">{t("papers.libraryName")}</span>
          <input autoFocus value={name} onChange={(event) => setName(event.target.value)} className={FIELD} />
        </label>
        {withDescription && (
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-ink-2">{t("papers.libraryDescription")}</span>
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              rows={2}
              className={FIELD}
            />
          </label>
        )}
      </form>
      {error != null && (
        <p role="alert" className="text-xs text-danger">
          {messageText(error)}
        </p>
      )}
    </Dialog>
  );
}

/** Says, with the library's own counts, what deleting it does before it happens. */
function DeleteDialog({
  library,
  onClose,
  onDeleted,
}: {
  library: LibrarySummary;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const [impact, setImpact] = useState<LibraryDeletionImpact | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);
  useEffect(() => {
    let current = true;
    api
      .getLibraryDeletionImpact(library.id)
      .then((result) => {
        if (current) setImpact(result);
      })
      .catch((err: unknown) => {
        if (current) setError(readError(err));
      });
    return () => {
      current = false;
    };
  }, [library.id]);
  const remove = () => {
    setBusy(true);
    setError(null);
    api
      .deleteLibrary(library.id)
      .then(() => {
        onDeleted();
        onClose();
      })
      .catch((err: unknown) => setError(readError(err)))
      .finally(() => setBusy(false));
  };
  const lines: ReactNode[] = [];
  if (impact != null) {
    const shared = impact.papers - impact.onlyHere;
    if (impact.papers === 0) lines.push(t("papers.deleteNoPapers"));
    if (impact.onlyHere > 0) lines.push(t("papers.deleteOrphans", { count: impact.onlyHere }));
    if (shared > 0) lines.push(t("papers.deleteShared", { count: shared }));
    if (impact.runsDeleted > 0) lines.push(t("papers.deleteRuns", { count: impact.runsDeleted }));
    if (impact.runsKept > 0) lines.push(t("papers.keepRuns", { count: impact.runsKept }));
  }
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t("papers.deleteLibraryTitle", { name: library.displayName })}
      footer={
        <>
          <Button onClick={onClose}>{t("papers.cancel")}</Button>
          <Button
            variant="danger"
            icon={Trash2}
            loading={busy}
            disabled={impact == null || impact.running > 0 || busy}
            onClick={remove}
          >
            {t("papers.deleteLibrary")}
          </Button>
        </>
      }
    >
      {impact == null && error == null && (
        <p className="flex items-center gap-2 text-muted">
          <Loader2 size={14} className="animate-spin" />
          {t("papers.deleteCounting")}
        </p>
      )}
      {lines.length > 0 && (
        <ul className="list-disc space-y-1.5 pl-5 leading-relaxed text-ink-2">
          {lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      )}
      {impact != null && impact.running > 0 && (
        <p className="text-xs text-danger">{t("papers.deleteRunning", { count: impact.running })}</p>
      )}
      {error != null && (
        <p role="alert" className="text-xs text-danger">
          {messageText(error)}
        </p>
      )}
    </Dialog>
  );
}
