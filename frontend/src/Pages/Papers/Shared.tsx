export const CHUNK_WINDOW = 5;

export { Badge } from "@/Components/Ui";

/** Three-way filter used by the library sidebar; a thin wrapper around the shared Segmented control. */
export function Segmented({
  value,
  options,
  onChange,
}: {
  value: string;
  options: Array<[string, string]>;
  onChange: (value: string) => void;
}) {
  return (
    <div role="radiogroup" className="grid grid-cols-3 rounded-md border border-line bg-surface-2 p-0.5">
      {options.map(([key, label]) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={value === key}
          onClick={() => onChange(key)}
          className={`h-7 rounded text-xs font-medium transition-colors ${
            value === key ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
