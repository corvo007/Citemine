import { randomUUID } from "node:crypto";
import { log } from "@/Lib/Logger";
import { redactor } from "@/Lib/Telemetry/Scrub";
import { eventNameSchema, eventPropertiesSchema, type EventProperties } from "@/Types/Telemetry";

/** Mixpanel keeps 255 bytes of a string property; a longer one is cut at a character boundary, marked. */
const MAX_STRING_BYTES = 255;
/** And 8 KB of a list. */
const MAX_LIST_ITEMS = 100;

function fitString(value: string): string {
  const bytes = Buffer.from(value, "utf8");
  if (bytes.byteLength <= MAX_STRING_BYTES) return value;
  let cut = MAX_STRING_BYTES - 3;
  while (cut > 0 && ((bytes[cut] ?? 0) & 0xc0) === 0x80) cut--;
  return `${bytes.subarray(0, cut).toString("utf8")}…`;
}

/** Credentials out, strings fitted to Mixpanel's limits. */
function fitProperties(properties: EventProperties): EventProperties {
  const redact = redactor();
  const fit = (value: string | number | boolean | null) =>
    typeof value === "string" ? fitString(redact(value)) : value;
  return Object.fromEntries(
    Object.entries(properties).map(([key, value]) => [
      key,
      Array.isArray(value) ? value.slice(0, MAX_LIST_ITEMS).map(fit) : fit(value),
    ]),
  );
}

/**
 * Usage events to Mixpanel's /track, batched: a call only queues (never awaits, never throws), a timer
 * or a full batch sends. A failed batch is dropped and counted, not retried: telemetry must never slow
 * or break the app, and the count (sent with `daemon_stopped`) says how much is lost before anyone
 * builds a relay for it. Direct `fetch`, not the Mixpanel SDK: one endpoint, no person profiles.
 */

// `?ip=1` lets Mixpanel resolve coarse country/region/city from the connecting IP and discard the raw IP.
const ENDPOINT = "https://api.mixpanel.com/track?ip=1";
const FLUSH_INTERVAL_MS = 60_000;
const BATCH_SIZE = 50;
/** Events held while the network is down; the oldest go first. */
const MAX_QUEUE = 500;
const REQUEST_TIMEOUT_MS = 5_000;

interface MixpanelEvent {
  event: string;
  properties: Record<string, unknown>;
}

export interface MixpanelSinkOptions {
  token: string;
  distinctId: string;
  /** Sent with every event: version, platform, session. */
  common: Record<string, string | number | boolean | null>;
  /** Print instead of sending (CITEMINE_TELEMETRY_DEBUG). */
  debug: boolean;
  /** The counters aggregated since the last send, taken at each send and sent in the same batch. */
  aggregates?: () => Array<{ event: string; properties: EventProperties }>;
}

export class MixpanelSink {
  private queue: MixpanelEvent[] = [];
  private timer: NodeJS.Timeout | null = null;
  private sending: Promise<void> | null = null;
  private failures = 0;

  constructor(private readonly options: MixpanelSinkOptions) {
    this.timer = setInterval(() => void this.flush(), FLUSH_INTERVAL_MS);
    this.timer.unref();
  }

  /** Batches that could not be delivered since this process started. */
  get deliveryFailures(): number {
    return this.failures;
  }

  enqueue(event: string, properties: EventProperties): void {
    this.push(event, properties);
    if (this.queue.length >= BATCH_SIZE) void this.flush();
  }

  private push(event: string, properties: EventProperties): void {
    const name = eventNameSchema.safeParse(event);
    const props = eventPropertiesSchema.safeParse(properties);
    if (!name.success || !props.success) {
      // A malformed name or property is a bug in the caller; the event is dropped rather than sent unchecked.
      log.warn({ module: "Telemetry", event }, "Invalid telemetry event dropped");
      return;
    }
    this.queue.push({
      event: name.data,
      properties: {
        ...this.options.common,
        ...fitProperties(props.data),
        token: this.options.token,
        distinct_id: this.options.distinctId,
        time: Date.now(),
        $insert_id: randomUUID(),
      },
    });
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
  }

  /** Send what is queued; resolves when sent or dropped, never rejects. */
  async flush(): Promise<void> {
    if (this.sending != null) return this.sending;
    // Pushed, not enqueued: a full queue would start another send from inside this one, which takes the
    // same counters again, and so on until the stack overflows and the batch is lost.
    for (const { event, properties } of this.options.aggregates?.() ?? []) this.push(event, properties);
    if (this.queue.length === 0) return;
    const batch = this.queue.splice(0, this.queue.length);
    this.sending = this.send(batch).finally(() => {
      this.sending = null;
    });
    return this.sending;
  }

  private async send(batch: MixpanelEvent[]): Promise<void> {
    if (this.options.debug) {
      for (const event of batch) process.stderr.write(`[telemetry] event ${JSON.stringify(event)}\n`);
      return;
    }
    for (let i = 0; i < batch.length; i += 2000) {
      const chunk = batch.slice(i, i + 2000);
      try {
        const response = await fetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "text/plain" },
          body: JSON.stringify(chunk),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
      } catch (err) {
        this.failures++;
        // Warned once per process: offline, every minute would repeat it.
        const level = this.failures === 1 ? "warn" : "debug";
        log[level](
          { module: "Telemetry", events: chunk.length, failures: this.failures },
          `Usage events not delivered, dropped: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  /**
   * Stop the timer and send what is left, waiting at most `timeoutMs`. A send already running took only
   * the events queued before it: the rest and the counters go in one more batch after it.
   */
  async close(timeoutMs: number): Promise<void> {
    if (this.timer != null) clearInterval(this.timer);
    this.timer = null;
    const drain = async (): Promise<void> => {
      await this.sending;
      await this.flush();
    };
    await Promise.race([drain(), new Promise<void>((resolve) => setTimeout(resolve, timeoutMs).unref())]);
  }
}
