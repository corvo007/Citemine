import type { Json } from "@/Lib/Telemetry/Scrub";

/**
 * Text the agents and the writer produced: notes, thinking, the report and its sections, the abstract,
 * questions put to the user. It leaves the machine only with feedback; usage events (`dr_event`) and run
 * files keep its length. One rule for both, so a new event or field cannot be hidden in one and sent
 * in the other.
 */

/** Deep Research events whose whole payload is produced text. */
const PRODUCED_TEXT_EVENTS = new Set([
  "answer",
  "answer_delta",
  "dr_agent_text",
  "dr_agent_thinking",
  "dr_writing_facts",
  "dr_ask_user",
]);

/** Fields that hold produced text in any event: a section's text and handoff note, the abstract. */
const PRODUCED_TEXT_FIELDS = new Set(["text", "content", "answer", "report", "summary", "markdown", "handoff"]);

/** Whether a field of an event holds produced text. */
export function isProducedText(eventType: string, field: string): boolean {
  return PRODUCED_TEXT_EVENTS.has(eventType) || PRODUCED_TEXT_FIELDS.has(field);
}

function strip(value: Json, hide: boolean): Json {
  if (typeof value === "string") return hide ? { chars: value.length } : value;
  if (Array.isArray(value)) return value.map((item) => strip(item, hide));
  if (value != null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, strip(item, hide || PRODUCED_TEXT_FIELDS.has(key))]),
    );
  }
  return value;
}

/** An event's data with each produced string, at any depth, replaced by `{ chars }`; the rest as it is. */
export function withoutProducedText(eventType: string, data: Json): Json {
  return strip(data, PRODUCED_TEXT_EVENTS.has(eventType));
}
