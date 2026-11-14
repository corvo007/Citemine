import { useTranslation } from "react-i18next";
import { Badge } from "@/Components/Ui";
import type { DiscourseFunction } from "@/Types/Discourse";
import { FUNCTION_LABEL_KEY, FUNCTION_TONE } from "./Functions";

/** A switch for one sentence function: its name and how many it stands for, in the function's tone when on. */
export function FunctionChip({
  fn,
  count,
  active,
  onToggle,
}: {
  fn: DiscourseFunction;
  count: number;
  active: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onToggle}
      className="rounded focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
    >
      <Badge tone={active ? FUNCTION_TONE[fn] : "outline"}>
        {t(FUNCTION_LABEL_KEY[fn])}
        <span className="ml-1 tabular-nums opacity-70">{count}</span>
      </Badge>
    </button>
  );
}
