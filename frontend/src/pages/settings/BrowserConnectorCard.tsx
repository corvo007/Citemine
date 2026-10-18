import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api/client";
export function BrowserConnectorCard() {
  const [status, setStatus] = useState("Checking connector…");
  const [code, setCode] = useState("");
  const refresh = () =>
    apiFetch<{ connected: boolean; paired: boolean }>("/api/browser-connector/status")
      .then((s) =>
        setStatus(s.connected ? "Browser connected" : s.paired ? "Paired · open Edge to connect" : "Not paired"),
      )
      .catch((e) => setStatus(String(e)));
  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="rounded-lg border p-4 space-y-2">
      <h3 className="font-medium">Edge / Chrome Connector</h3>
      <p>{status}</p>
      <p className="text-sm text-muted-foreground">
        Save papers to your CiteMine library through your signed-in browser. Install extensions/citemine-connector, then
        enter a pairing code in its popup. Add Edge / Chrome Connector to Download Providers to use it before other PDF
        downloads.
      </p>
      <button
        type="button"
        className="rounded border px-3 py-2"
        onClick={() => {
          void apiFetch<{ code: string }>("/api/browser-connector/pairing", { method: "POST" })
            .then((r) => setCode(r.code))
            .catch((e) => setStatus(String(e)));
        }}
      >
        Generate pairing code
      </button>
      {code && <p className="font-mono">{code} · valid for 5 minutes</p>}
    </div>
  );
}
