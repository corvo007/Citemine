import { i18n } from "@/Lib/I18n";

/** Keep application text translatable while it lives in state; source text stays verbatim. */
export type UiMessage = string | {
  key: string;
  values?: { readonly [name: string]: UiMessage | number };
};

export function messageText(message: UiMessage): string {
  if (typeof message === "string") return message;
  const values = Object.fromEntries(
    Object.entries(message.values ?? {}).map(([name, value]) => [
      name,
      typeof value === "number" ? value : messageText(value),
    ]),
  );
  return i18n.t(message.key, values);
}

/** The Error message remains readable to logs; UI state keeps its translation information. */
export class LocalizedError extends Error {
  constructor(readonly displayMessage: UiMessage) {
    super(messageText(displayMessage));
    this.name = "LocalizedError";
  }
}
