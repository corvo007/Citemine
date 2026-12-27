import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { Dialog } from "@/Components/Dialog";
import { Badge, Button } from "@/Components/Ui";
import type { DiscoveredModel } from "@/Lib/Api/Types";
import { Field } from "./Fields";

const CHECKBOX_CLASS = "h-4 w-4 shrink-0 accent-[var(--accent)]";

/**
 * The models a provider lists, for the user to pick which to add: nothing is added unpicked. A long
 * list (SiliconFlow lists about a hundred) is narrowed by the filter; a model the provider entry
 * already has is shown as added and is not offered again. Mounted while open.
 */
export function ModelDiscoveryDialog({
  providerName,
  discovered,
  existing,
  onAdd,
  onClose,
}: {
  providerName: string;
  discovered: readonly DiscoveredModel[];
  /** Model IDs the provider entry already has. */
  existing: ReadonlySet<string>;
  onAdd: (picked: DiscoveredModel[]) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  // A model listed twice is offered once.
  const models = useMemo(() => [...new Map(discovered.map((model) => [model.id, model])).values()], [discovered]);
  const query = filter.trim().toLowerCase();
  const shown = models.filter((model) => `${model.id} ${model.name}`.toLowerCase().includes(query));
  const pickable = shown.filter((model) => !existing.has(model.id));
  const pick = (ids: string[], on: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("settings.discoverTitle", { name: providerName })}
      description={t("settings.discoverSummary", {
        count: models.length,
        added: models.filter((model) => existing.has(model.id)).length,
      })}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            variant="primary"
            icon={Plus}
            disabled={picked.size === 0}
            onClick={() => onAdd(models.filter((model) => picked.has(model.id)))}
          >
            {t("settings.discoverAdd", { count: picked.size })}
          </Button>
        </>
      }
    >
      <Field label={t("settings.discoverFilter")} value={filter} onChange={setFilter} autoFocus />
      <label className="flex cursor-pointer items-center gap-2 text-ink-2">
        <input
          type="checkbox"
          checked={pickable.length > 0 && pickable.every((model) => picked.has(model.id))}
          disabled={pickable.length === 0}
          onChange={(event) =>
            pick(
              pickable.map((model) => model.id),
              event.target.checked,
            )
          }
          className={CHECKBOX_CLASS}
        />
        {t("settings.discoverPickShown", { count: pickable.length })}
      </label>
      <div className="max-h-72 overflow-y-auto rounded-md border border-line">
        {shown.map((model) => {
          const present = existing.has(model.id);
          return (
            <label
              key={model.id}
              className={`flex items-center gap-2 border-b border-line px-3 py-1.5 last:border-0 ${present ? "text-muted" : "cursor-pointer text-ink hover:bg-surface-2"}`}
            >
              <input
                type="checkbox"
                checked={present || picked.has(model.id)}
                disabled={present}
                onChange={(event) => pick([model.id], event.target.checked)}
                className={CHECKBOX_CLASS}
              />
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="block break-all font-mono text-xs">{model.id}</span>
                {model.name !== model.id && <span className="block break-words text-xs text-muted">{model.name}</span>}
              </span>
              {present && <Badge tone="outline">{t("settings.discoverPresent")}</Badge>}
            </label>
          );
        })}
        {shown.length === 0 && (
          <p className="px-3 py-2 text-muted">
            {t(models.length === 0 ? "settings.discoverNone" : "settings.discoverNoMatch")}
          </p>
        )}
      </div>
    </Dialog>
  );
}
