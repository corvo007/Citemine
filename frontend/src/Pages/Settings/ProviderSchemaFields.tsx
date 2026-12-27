import { useTranslation } from "react-i18next";
import { AlertTriangle, Puzzle, Trash2 } from "lucide-react";
import type { ProviderFieldDescriptor, ProviderUiDescriptor } from "@/Lib/Api/Types";
import { IconButton } from "@/Components/Ui";
import { CheckboxField, Field, NumberField, ProviderRow, SelectField } from "./Fields";

function builtinFieldLabel(name: string, t: (key: string) => string): string | null {
  switch (name) {
    case "timeoutMs":
      return t("settings.timeoutMs");
    case "proxyUrl":
      return t("settings.proxyUrl");
    case "apiKey":
      return "API Key";
    case "mirror":
      return t("settings.mirror");
    case "email":
      return t("settings.email");
    case "token":
      return "Token";
    case "skipHeadValidation":
      return t("settings.skipHead");
    case "insttoken":
      return t("settings.instToken");
    case "modelVersion":
      return t("settings.model");
    case "apiUrl":
      return "API URL";
    case "confidenceThreshold":
      return t("settings.confidence");
    case "enableTableRecognition":
      return t("settings.tableRecognition");
    default:
      return null;
  }
}

function humanizeFieldName(name: string): string {
  const spaced = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  return spaced.length > 0 ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : name;
}

function resolveFieldLabel(field: ProviderFieldDescriptor, t: (key: string) => string): string {
  if (field.labelKey != null && field.labelKey.length > 0) return t(field.labelKey);
  if (field.label != null && field.label.length > 0) return field.label;
  return builtinFieldLabel(field.name, t) ?? humanizeFieldName(field.name);
}

function formatEnumOptionLabel(option: string): string {
  if (option === "vlm") return "VLM";
  if (option === "pipeline") return "Pipeline";
  if (option.length <= 3 && /^[a-z0-9]+$/.test(option)) return option.toUpperCase();
  return humanizeFieldName(option);
}

export function resolveProviderTitle(descriptor: ProviderUiDescriptor, t: (key: string) => string): string {
  if (descriptor.titleKey != null && descriptor.titleKey.length > 0) return t(descriptor.titleKey);
  return descriptor.title;
}

export function ProviderSchemaFields({
  descriptor,
  config,
  onChangeField,
}: {
  descriptor: ProviderUiDescriptor;
  config: object;
  onChangeField: (name: string, value: string | number | boolean) => void;
}) {
  const { t } = useTranslation();
  const values = new Map<string, unknown>(Object.entries(config));

  if (descriptor.fields.length === 0) return null;

  return (
    <>
      {descriptor.fields.map((field) => {
        const label = resolveFieldLabel(field, t);
        const raw = values.get(field.name);

        if (field.kind === "boolean") {
          const checked = typeof raw === "boolean" ? raw : Boolean(field.defaultValue);
          return (
            <CheckboxField
              key={field.name}
              label={label}
              className="sm:col-span-2 xl:col-span-3"
              checked={checked}
              onChange={(next) => onChangeField(field.name, next)}
            />
          );
        }

        if (field.kind === "number") {
          const num = typeof raw === "number" && Number.isFinite(raw) ? raw : Number(field.defaultValue);
          return (
            <NumberField
              key={field.name}
              label={label}
              value={num}
              step={field.integer === false ? "0.05" : "1"}
              onChange={(next) => onChangeField(field.name, next)}
            />
          );
        }

        if (field.kind === "enum") {
          const opts = (field.options ?? []).map((opt) => ({
            value: opt,
            label: formatEnumOptionLabel(opt),
          }));
          const strVal =
            typeof raw === "string" && opts.some((o) => o.value === raw) ? raw : String(field.defaultValue);
          return (
            <SelectField
              key={field.name}
              label={label}
              value={strVal}
              options={opts}
              onChange={(next) => onChangeField(field.name, next)}
            />
          );
        }

        const textVal = typeof raw === "string" ? raw : String(field.defaultValue ?? "");
        return (
          <Field
            key={field.name}
            label={label}
            type={field.secret ? "password" : "text"}
            value={textVal}
            onChange={(next) => onChangeField(field.name, next)}
          />
        );
      })}
    </>
  );
}

export function ConfiguredProviderCard({
  descriptor,
  providerId,
  enabled,
  config,
  onEnabled,
  onRemove,
  onChangeField,
}: {
  descriptor: ProviderUiDescriptor | undefined;
  providerId: string;
  enabled: boolean;
  config: object;
  onEnabled: (enabled: boolean) => void;
  onRemove: () => void;
  onChangeField?: (name: string, value: string | number | boolean) => void;
}) {
  const { t } = useTranslation();
  if (descriptor == null) {
    return <UnloadedProviderTombstoneRow provider={providerId} onRemove={onRemove} />;
  }
  const title = resolveProviderTitle(descriptor, t);
  const hasFields = descriptor.fields.length > 0 && onChangeField != null;
  return (
    <ProviderRow
      title={descriptor.origin === "plugin" ? `${title} (${t("settings.pluginSourceBadge")})` : title}
      enabled={enabled}
      onEnabled={onEnabled}
      onRemove={onRemove}
    >
      {hasFields ? (
        <ProviderSchemaFields descriptor={descriptor} config={config} onChangeField={onChangeField} />
      ) : undefined}
    </ProviderRow>
  );
}

export function UnloadedProviderTombstoneRow({
  provider,
  onRemove,
}: {
  provider: string;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      data-testid={`unloaded-provider-${provider}`}
      className="rounded-lg border border-dashed border-warn/50 bg-surface-2/60 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Puzzle size={14} className="shrink-0 text-warn" />
          <h3 className="font-mono text-sm font-medium text-ink">{provider}</h3>
          <span className="inline-flex items-center gap-1 rounded-full border border-warn/40 bg-warn/10 px-2 py-0.5 text-[11px] font-medium text-warn">
            <AlertTriangle size={11} />
            {t("settings.unloadedPluginBadge")}
          </span>
        </div>
        <IconButton
          label={t("settings.remove")}
          icon={Trash2}
          onClick={onRemove}
          className="hover:bg-danger-soft hover:text-danger"
        />
      </div>
      <p className="mt-1.5 text-xs leading-5 text-muted">{t("settings.unloadedPluginHint")}</p>
    </div>
  );
}
