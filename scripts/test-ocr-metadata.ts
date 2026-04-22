/**
 * Inspect raw OCR API responses to understand metadata structure for pageNum assignment.
 * Prints JSON structure summary, NOT full content.
 */
import "dotenv/config";
import { readFile } from "node:fs/promises";
import { initializeDatabase } from "@/DB/Seed";
import { getSettings } from "@/Services/Settings";
import { http } from "@/Lib/HttpClient";
import { unzipSync } from "fflate";

initializeDatabase();
const s = getSettings();

const PDF = process.argv[2] ?? "data/papers/29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf";
console.log("PDF:", PDF, "\n");

// ─── GLM-OCR ───────────────────────────────────────────────
const glm = s.ocr.providers.find((p) => p.provider === "glm_ocr") as { apiKey: string; timeoutMs: number } | undefined;
if (glm?.apiKey) {
  console.log("=== GLM-OCR raw response structure ===\n");
  const fileBytes = await readFile(PDF);
  const fileData = "data:application/pdf;base64," + fileBytes.toString("base64");

  const resp = await http.fetch("https://api.z.ai/api/paas/v4/layout_parsing", {
    method: "POST",
    headers: { Authorization: `Bearer ${glm.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "glm-ocr", file: fileData, return_crop_images: true }),
    timeout: glm.timeoutMs ?? 120000,
  });
  const data = await resp.json() as Record<string, unknown>;

  // Top-level keys
  console.log("Top-level keys:", Object.keys(data));
  console.log("md_results length:", typeof data.md_results === "string" ? data.md_results.length : "N/A");

  // layout_details structure
  const ld = data.layout_details as unknown[][];
  if (Array.isArray(ld)) {
    console.log("layout_details: array of", ld.length, "pages");
    for (let p = 0; p < Math.min(3, ld.length); p++) {
      const page = ld[p]!;
      console.log(`\n  Page ${p}: ${page.length} elements`);
      for (let i = 0; i < Math.min(3, page.length); i++) {
        const el = page[i] as Record<string, unknown>;
        console.log(`    [${i}] keys:`, Object.keys(el));
        console.log(`         label=${el.label} native_label=${el.native_label}`);
        console.log(`         content: ${String(el.content ?? "").slice(0, 80)}...`);
        if (el.bbox_2d) console.log(`         bbox_2d:`, el.bbox_2d);
      }
      if (page.length > 3) console.log(`    ... +${page.length - 3} more elements`);
    }
    if (ld.length > 3) console.log(`  ... +${ld.length - 3} more pages`);
  }

  // Anchor matching test for GLM-OCR
  const md = data.md_results as string;
  if (md && Array.isArray(ld)) {
    console.log("\n=== GLM-OCR Anchor Matching Test ===\n");
    console.log("md_results length:", md.length);

    for (let p = 0; p < ld.length; p++) {
      const page = ld[p]! as Array<Record<string, unknown>>;
      console.log(`\n  ── Page ${p}: ${page.length} elements ──`);
      for (let i = 0; i < page.length; i++) {
        const el = page[i]!;
        const content = String(el.content ?? "");
        console.log(`    [${i}] ${el.label}/${el.native_label}  "${content.slice(0, 80)}${content.length > 80 ? "..." : ""}"`);
      }

      // Find first text element with substantial content
      const firstText = page.find((el) => {
        const label = String(el.native_label ?? el.label ?? "");
        return (label === "text" || label === "abstract" || label === "doc_title") && String(el.content ?? "").length > 20;
      });
      if (firstText) {
        const content = String(firstText.content ?? "");
        const anchor = content.slice(0, 50).trim();
        const pos = md.indexOf(anchor);
        console.log(`    >>> ANCHOR: "${anchor}"`);
        console.log(`    >>> IN MD:  pos=${pos}  (${pos >= 0 ? ((pos / md.length) * 100).toFixed(1) + "%" : "NOT FOUND!"})`);
      } else {
        console.log(`    >>> No text element found for anchor`);
      }
    }
  }
} else {
  console.log("GLM-OCR: no apiKey configured, skipping\n");
}

// ─── MinerU ────────────────────────────────────────────────
const mineru = s.ocr.providers.find((p) => p.provider === "mineru") as { token: string; modelVersion: string; apiUrl?: string } | undefined;
if (mineru?.token) {
  console.log("\n\n=== MinerU raw ZIP structure ===\n");
  const apiUrl = mineru.apiUrl ?? "https://mineru.net/api/v4";

  // Upload
  const fileBytes = await readFile(PDF);
  const uploadResp = await http.fetch(`${apiUrl}/file-urls/batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${mineru.token}` },
    body: JSON.stringify({ files: [{ name: "test.pdf" }], model_version: mineru.modelVersion }),
    timeout: 15000,
  });
  const uploadData = (await uploadResp.json()) as { data: { batch_id: string; file_urls: string[] } };
  const batchId = uploadData.data.batch_id;
  const uploadUrl = uploadData.data.file_urls[0]!;

  await http.fetch(uploadUrl, { method: "PUT", body: fileBytes, timeout: 60000 });
  console.log("Uploaded, batch_id:", batchId);

  // Poll
  let zipUrl = "";
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const pollResp = await http.fetch(`${apiUrl}/extract-results/batch/${batchId}`, {
      headers: { Authorization: `Bearer ${mineru.token}` },
      timeout: 15000,
    });
    const pollData = (await pollResp.json()) as { data: { extract_result: Array<{ state: string; full_zip_url?: string }> } };
    const result = pollData.data.extract_result[0]!;
    if (result.state === "done") { zipUrl = result.full_zip_url!; break; }
    if (result.state === "failed") { console.log("MinerU FAILED"); break; }
    process.stdout.write(".");
  }
  if (!zipUrl) { console.log("MinerU: no zip URL"); process.exit(0); }

  console.log("\nDownloading ZIP...");
  const zipResp = await http.fetch(zipUrl, { timeout: 60000 });
  const zipData = new Uint8Array(await zipResp.arrayBuffer());
  const files = unzipSync(zipData);

  console.log("ZIP entries:", Object.keys(files).length);
  for (const name of Object.keys(files)) {
    console.log(`  ${name} (${files[name]!.length} bytes)`);
  }

  // Read full.md for anchor matching test
  const mdKey = Object.keys(files).find((n) => n.endsWith(".md"));
  const fullMd = mdKey ? new TextDecoder().decode(files[mdKey]!) : "";
  console.log("full.md length:", fullMd.length, "chars");

  // content_list_v2.json — detailed inspection
  const clv2Key = Object.keys(files).find((n) => n.includes("content_list_v2"));
  if (clv2Key) {
    const clv2 = JSON.parse(new TextDecoder().decode(files[clv2Key]!)) as Record<string, unknown[]>;
    const pageKeys = Object.keys(clv2).sort((a, b) => Number(a) - Number(b));
    console.log("\ncontent_list_v2.json pages:", pageKeys.length);

    // Helper: extract plain text from MinerU v2 content object
    function extractText(el: Record<string, unknown>): string {
      const c = el.content as Record<string, unknown>;
      if (!c) return "";
      // paragraph_content / title_content / page_header_content / page_number_content
      for (const key of ["paragraph_content", "title_content", "page_header_content", "page_footer_content", "page_number_content"]) {
        const arr = c[key] as Array<{ type: string; content: string }> | undefined;
        if (arr?.[0]?.content) return arr[0].content;
      }
      // list — first item
      const items = (c as { list_items?: Array<{ item_content?: Array<{ content: string }> }> }).list_items;
      if (items?.[0]?.item_content?.[0]?.content) return items[0].item_content[0].content;
      return "";
    }

    for (const pageKey of pageKeys) {
      const pageElements = clv2[pageKey]!;
      console.log(`\n  ── Page ${pageKey}: ${pageElements.length} elements ──`);
      for (let i = 0; i < pageElements.length; i++) {
        const el = pageElements[i] as Record<string, unknown>;
        const text = extractText(el);
        const c = el.content as Record<string, unknown>;
        const extra = el.type === "list" ? ` [list_type=${c?.list_type}]` : "";
        console.log(`    [${i}] ${el.type}${extra}  "${text.slice(0, 80)}${text.length > 80 ? "..." : ""}"`);
      }

      // Anchor test: first paragraph/title → find in markdown
      const firstText = pageElements.find((e) => {
        const el = e as Record<string, unknown>;
        return el.type === "paragraph" || el.type === "title";
      }) as Record<string, unknown> | undefined;
      if (firstText) {
        const text = extractText(firstText);
        if (text.length > 20) {
          const anchor = text.slice(0, 50).trim();
          const pos = fullMd.indexOf(anchor);
          console.log(`    >>> ANCHOR: "${anchor}"`);
          console.log(`    >>> IN MD:  pos=${pos}  (${pos >= 0 ? ((pos / fullMd.length) * 100).toFixed(1) + "%" : "NOT FOUND!"})`);
        }
      }
    }
  }

  // Also check layout.json structure (488KB — just print top-level)
  const layoutKey = Object.keys(files).find((n) => n === "layout.json");
  if (layoutKey) {
    const layout = JSON.parse(new TextDecoder().decode(files[layoutKey]!)) as Record<string, unknown>;
    console.log("\nlayout.json top-level keys:", Object.keys(layout));
    if (Array.isArray(layout.page_info)) {
      console.log("  page_info: array of", layout.page_info.length, "pages");
      const p0 = layout.page_info[0] as Record<string, unknown>;
      if (p0) console.log("  page_info[0] keys:", Object.keys(p0));
    }
  }
} else {
  console.log("MinerU: no token configured, skipping");
}

process.exit(0);
