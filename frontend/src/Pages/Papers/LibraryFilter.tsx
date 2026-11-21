import { Segmented as UiSegmented } from "@/Components/Ui";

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
    <UiSegmented
      value={value}
      options={options.map(([key, label]) => ({ value: key, label }))}
      onChange={onChange}
      className="grid w-full grid-cols-3"
    />
  );
}
