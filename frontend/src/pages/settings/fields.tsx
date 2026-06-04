import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Save, Trash2 } from "lucide-react";

export function Header({ title, onSave, busy, saveLabel }: { title: string; onSave: () => Promise<void>; busy: boolean; saveLabel?: string }) {
  const { t } = useTranslation();
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-lg font-semibold text-slate-950">{title}</h1>
      <button
        type="button"
        onClick={() => void onSave()}
        disabled={busy}
        className="flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Save size={14} />
        {busy ? t("settings.processing") : (saveLabel ?? t("settings.saved"))}
      </button>
    </div>
  );
}

export function SectionBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h2 className="mb-3 text-sm font-semibold text-slate-800">{title}</h2>
      {children}
    </div>
  );
}

export function ProviderGroup<T extends string>({
  title,
  options,
  existing,
  onAdd,
  children,
}: {
  title: string;
  options: Array<{ value: T; label: string }>;
  existing: string[];
  onAdd: (value: T) => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(options[0]?.value ?? ("" as T));
  const available = options.filter((option) => !existing.includes(option.value));

  useEffect(() => {
    if (available.length > 0 && !available.some((option) => option.value === value)) setValue(available[0].value);
  }, [available, value]);

  return (
    <SectionBlock title={title}>
      <div className="space-y-2">
        {children}
        {existing.length === 0 && <div className="rounded-md border border-dashed border-slate-200 px-3 py-2 text-sm text-slate-400">{t("settings.noConfig")}</div>}
        <div className="flex max-w-md gap-2">
          <select
            value={value}
            disabled={available.length === 0}
            onChange={(event) => setValue(event.target.value as T)}
            className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-50 disabled:text-slate-400"
          >
            {available.length === 0 ? (
              <option value="">{t("settings.allAdded")}</option>
            ) : (
              available.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))
            )}
          </select>
          <button
            type="button"
            disabled={available.length === 0}
            onClick={() => onAdd(value)}
            className="flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus size={14} />
            {t("settings.add")}
          </button>
        </div>
      </div>
    </SectionBlock>
  );
}

export function ProviderRow({
  title,
  enabled,
  onEnabled,
  onRemove,
  children,
}: {
  title: string;
  enabled: boolean;
  onEnabled: (enabled: boolean) => void;
  onRemove: () => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="rounded-md border border-slate-200 p-3">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`h-2 w-2 rounded-full ${enabled ? "bg-emerald-500" : "bg-slate-300"}`} />
          <h3 className="text-sm font-medium text-slate-800">{title}</h3>
        </div>
        <div className="flex items-center gap-2">
          <CheckboxField label={t("settings.enable")} checked={enabled} onChange={onEnabled} compact />
          <button type="button" onClick={onRemove} aria-label={t("settings.remove")} title={t("settings.remove")} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600">
            <Trash2 size={15} />
          </button>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">{children}</div>
    </div>
  );
}

export function RoleSelect({
  label,
  value,
  options,
  inheritValue,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<{ id: string; label: string }>;
  inheritValue?: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <label className="flex items-center gap-3 border-b border-slate-100 px-3 py-2.5 text-sm last:border-0">
      <span className="w-36 shrink-0 text-slate-600">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm outline-none focus:border-blue-400"
      >
        <option value="">{t("settings.unassigned")}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
      {inheritValue === true && <span className="text-xs text-slate-400">{t("settings.inherit")}</span>}
    </label>
  );
}

export function Field({
  label,
  value,
  onChange,
  type = "text",
  className = "",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "password";
  className?: string;
}) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 block w-full min-w-0 rounded-md border border-slate-200 px-2.5 py-1.5 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
      />
    </label>
  );
}

export function NumberField({
  label,
  value,
  onChange,
  step = "1",
  className = "",
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  step?: string;
  className?: string;
}) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <input
        type="number"
        step={step}
        value={Number.isFinite(value) ? String(value) : ""}
        onChange={(event) => {
          const parsed = Number(event.target.value);
          onChange(Number.isFinite(parsed) ? parsed : value);
        }}
        className="mt-1 block w-full min-w-0 rounded-md border border-slate-200 px-2.5 py-1.5 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
      />
    </label>
  );
}

export function TextAreaField({
  label,
  value,
  onChange,
  className = "",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={3}
        className="mt-1 block w-full min-w-0 resize-y rounded-md border border-slate-200 px-2.5 py-1.5 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
      />
    </label>
  );
}

export function SelectField({
  label,
  value,
  options,
  onChange,
  className = "",
}: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 block w-full min-w-0 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function CheckboxField({
  label,
  checked,
  onChange,
  compact = false,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  compact?: boolean;
}) {
  return (
    <label className={`flex min-w-0 items-center gap-2 text-sm text-slate-700 ${compact ? "" : "py-1.5"}`}>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span className="truncate">{label}</span>
    </label>
  );
}

export function ActionButton({
  label,
  icon: Icon,
  busy,
  onClick,
  tone = "default",
}: {
  label: string;
  icon: typeof Save;
  busy: boolean;
  onClick: () => Promise<void>;
  tone?: "default" | "danger";
}) {
  return (
    <button
      type="button"
      onClick={() => void onClick()}
      disabled={busy}
      className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
        tone === "danger" ? "border border-red-200 text-red-600 hover:bg-red-50" : "border border-slate-200 text-slate-600 hover:bg-slate-50"
      }`}
    >
      <Icon size={14} />
      {label}
    </button>
  );
}
