import { createContext, useContext, useEffect, useId, useState, type InputHTMLAttributes } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Save, Trash2, Undo2, type LucideIcon } from "lucide-react";
import { Button, IconButton, cn, type ButtonVariant } from "@/Components/Ui";

const INPUT_CLASS =
  "mt-1 block h-9 w-full min-w-0 rounded-md border border-line bg-surface px-2.5 text-sm text-ink outline-none transition-colors placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent-soft disabled:bg-surface-2 disabled:text-muted";

/**
 * Set by the settings page around the open section while that section holds edits not yet saved;
 * its header then says so beside Save and offers to discard them.
 */
export const UnsavedEdits = createContext<{ discard: () => void } | null>(null);

export function Header({
  title,
  description,
  onSave,
  busy,
  saveLabel,
  icon = Save,
  variant = "primary",
}: {
  title: string;
  description?: string;
  onSave?: () => Promise<void>;
  busy: boolean;
  saveLabel?: string;
  icon?: LucideIcon;
  variant?: ButtonVariant;
}) {
  const { t } = useTranslation();
  const unsaved = useContext(UnsavedEdits);
  return (
    <div className="@container mb-6 border-b border-line pb-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="min-w-0 text-lg font-semibold tracking-tight text-ink">{title}</h1>
          {description != null && <p className="mt-1.5 max-w-2xl text-sm leading-6 text-muted">{description}</p>}
        </div>
        {onSave != null && (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            {unsaved != null && (
              <span className="whitespace-nowrap text-xs font-medium text-warn">{t("settings.unsavedEdits")}</span>
            )}
            <div className="flex items-center gap-2">
              {unsaved != null && (
                <Button
                  icon={Undo2}
                  disabled={busy}
                  onClick={(event) => {
                    // The button leaves with the edits it discards; keyboard focus moves on to Save beside it.
                    const save = event.currentTarget.nextElementSibling;
                    unsaved.discard();
                    if (save instanceof HTMLElement) save.focus();
                  }}
                >
                  {t("settings.discardEdits")}
                </Button>
              )}
              <Button variant={variant} icon={icon} loading={busy} onClick={() => void onSave?.()}>
                {busy ? t("settings.processing") : (saveLabel ?? t("settings.saved"))}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function SectionBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h2 className="mb-3 text-sm font-semibold text-ink">{title}</h2>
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
        {existing.length === 0 && (
          <div className="rounded-md border border-dashed border-line-strong px-3 py-2 text-sm text-muted">
            {t("settings.noConfig")}
          </div>
        )}
        <div className="flex max-w-md gap-2">
          <select
            value={value}
            disabled={available.length === 0}
            onChange={(event) => setValue(event.target.value as T)}
            className={cn(INPUT_CLASS, "mt-0 flex-1")}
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
          <Button size="md" icon={Plus} disabled={available.length === 0} onClick={() => onAdd(value)}>
            {t("settings.add")}
          </Button>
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
  /** The provider's own fields; a provider with none shows its header only. */
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className={cn("rounded-lg border border-line bg-surface p-3", !enabled && "opacity-80")}>
      <div className={cn("flex flex-wrap items-center justify-between gap-2", children != null && "mb-3")}>
        <div className="flex items-center gap-2">
          <span className={cn("h-2 w-2 rounded-full", enabled ? "bg-ok" : "bg-line-strong")} />
          <h3 className="text-sm font-medium text-ink">{title}</h3>
        </div>
        <div className="flex items-center gap-1">
          <CheckboxField label={t("settings.enable")} checked={enabled} onChange={onEnabled} compact />
          <IconButton
            label={t("settings.remove")}
            icon={Trash2}
            onClick={onRemove}
            className="hover:bg-danger-soft hover:text-danger"
          />
        </div>
      </div>
      {children != null && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">{children}</div>}
    </div>
  );
}

/**
 * One role's model. Every role is chosen on its own: an empty choice is "no model", never another
 * role's. A required role without one is flagged; the optional one offers "not configured" instead.
 */
export function RoleSelect({
  label,
  hint,
  value,
  options,
  optional = false,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string;
  options: Array<{ id: string; label: string }>;
  optional?: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const missing = !optional && value.length === 0;
  const hintId = useId();
  // Narrow screens put the select on its own line under the role, so model names are not cut to a few letters.
  return (
    <label className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 border-b border-line px-3 py-2.5 text-sm last:border-0 sm:grid-cols-[9rem_minmax(0,1fr)_4rem]">
      <span className="text-ink-2">{label}</span>
      <select
        value={value}
        aria-invalid={missing}
        aria-describedby={hint != null ? hintId : undefined}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          INPUT_CLASS,
          "col-span-2 row-start-2 mt-0 h-8 sm:col-span-1 sm:col-start-2 sm:row-start-1",
          missing && "border-warn",
        )}
      >
        <option value="">{t(optional ? "settings.roleNotConfigured" : "settings.roleNoModel")}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
      <span
        data-testid="role-requirement"
        className={cn("text-right text-xs", missing ? "font-medium text-warn" : "text-faint")}
      >
        {t(optional ? "settings.roleOptional" : "settings.roleRequired")}
      </span>
      {hint != null && (
        <span id={hintId} className="col-span-2 text-xs leading-5 text-muted sm:col-start-2">
          {hint}
        </span>
      )}
    </label>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return <span className="text-xs font-medium text-muted">{children}</span>;
}

/**
 * A secret (API key, token, proxy URL with credentials) is not a login password: browsers and
 * password managers should neither fill it in nor offer to save it.
 */
export const SECRET_INPUT_PROPS = {
  autoComplete: "off",
  "data-1p-ignore": true,
  "data-lpignore": "true",
  "data-bwignore": "true",
} as const;

/** Other input attributes pass through; a password-type field is treated as a secret (SECRET_INPUT_PROPS). */
export function Field({
  label,
  value,
  onChange,
  type = "text",
  className = "",
  ...inputProps
}: Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type" | "className"> & {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "password";
  className?: string;
}) {
  return (
    <label className={cn("block min-w-0", className)}>
      <FieldLabel>{label}</FieldLabel>
      <input
        {...inputProps}
        {...(type === "password" ? SECRET_INPUT_PROPS : {})}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={INPUT_CLASS}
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
  placeholder,
  optional,
}: {
  label: string;
  step?: string;
  className?: string;
  placeholder?: string;
} & (
  | { optional?: false; value: number; onChange: (value: number) => void }
  | { optional: true; value?: number; onChange: (value: number | undefined) => void }
)) {
  // Required numbers retain their stored value while empty; optional numbers clear to undefined.
  // An unfinished numeric entry ("-", "1e") must never clear an optional stored value.
  const stored = value != null && Number.isFinite(value) ? String(value) : "";
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className={cn("block min-w-0", className)}>
      <FieldLabel>{label}</FieldLabel>
      <input
        type="number"
        step={step}
        placeholder={placeholder}
        value={draft ?? stored}
        onFocus={() => setDraft(stored)}
        onBlur={() => setDraft(null)}
        onChange={(event) => {
          const text = event.target.value;
          setDraft(text);
          if (optional === true && text.trim().length === 0 && !event.target.validity.badInput) onChange(undefined);
          if (text.trim().length > 0 && Number.isFinite(Number(text))) onChange(Number(text));
        }}
        className={cn(INPUT_CLASS, "font-mono")}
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
    <label className={cn("block min-w-0", className)}>
      <FieldLabel>{label}</FieldLabel>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={3}
        className={cn(INPUT_CLASS, "h-auto resize-y py-1.5")}
      />
    </label>
  );
}

/** `onChange` gets the chosen option's own value, so a select over a union of literals stays typed. */
export function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
  className = "",
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  className?: string;
}) {
  const choose = (picked: string) => {
    const option = options.find((candidate) => candidate.value === picked);
    if (option != null) onChange(option.value);
  };
  return (
    <label className={cn("block min-w-0", className)}>
      <FieldLabel>{label}</FieldLabel>
      <select value={value} onChange={(event) => choose(event.target.value)} className={INPUT_CLASS}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A checkbox with a short label; what it does goes in `hint`, on its own line, rather than being cut off. */
export function CheckboxField({
  label,
  hint,
  checked,
  onChange,
  compact = false,
  className,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  compact?: boolean;
  className?: string;
}) {
  return (
    <label
      className={cn(
        "flex min-w-0 cursor-pointer items-start gap-2 text-sm text-ink-2",
        compact ? "px-1" : "py-1.5",
        className,
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
      />
      <span className="min-w-0">
        <span className="block">{label}</span>
        {hint != null && <span className="mt-0.5 block text-xs leading-5 text-muted">{hint}</span>}
      </span>
    </label>
  );
}

export function ActionButton({
  label,
  icon,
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
    <Button
      variant={tone === "danger" ? "danger" : "secondary"}
      icon={icon}
      disabled={busy}
      onClick={() => void onClick()}
    >
      {label}
    </Button>
  );
}
