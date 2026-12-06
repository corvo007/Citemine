// What each recording does in the real app. Every run is a real search on the local daemon; the runs a
// scenario creates are listed in the capture log and noted in the clip that uses them.

const QUESTION =
  "How high is oral PROTAC bioavailability in general, and what are the preclinical and clinical oral exposure data for ARV-110 and ARV-471?";

/** The run the search scenario recorded (2026-12-05, local mode, 53 passages from 33 papers, 31 s). */
export const QS_RUN = "q-1796411379131-uymsrv";

/** The English Deep Research run started for the film (2026-12-05); see the Report scene for its numbers. */
export const DR_RUN = process.env.DR_RUN ?? "q-1796406560263-q97oim";

async function collapseSidebar(rec) {
  const button = rec.page.locator('button[aria-label="Collapse sidebar"]');
  if ((await button.count()) > 0) await button.click();
  await rec.wait(400);
}

export const scenarios = {
  /** Type the question on a blank search page, run it, watch evidence and the answer stream in. */
  async search(rec) {
    await rec.page.goto("http://127.0.0.1:3000/search", { waitUntil: "load" });
    await rec.wait(2500);
    await collapseSidebar(rec);
    // Local mode (the page opens on Hybrid), set before recording through the mode's radio.
    await rec.page.locator('[role="radiogroup"] [aria-label="Local"]').first().dispatchEvent("click");
    await rec.wait(300);
    const box = rec.page.locator("textarea").first();
    await rec.start();
    await rec.wait(600);
    await rec.moveTo(box, 900, -180);
    await rec.click();
    await rec.wait(300);
    rec.mark("type");
    await rec.type(QUESTION, 30);
    await rec.wait(500);
    rec.mark("submit");
    await rec.page.keyboard.press("Enter");
    await rec.move(1100, 760, 900);
    // Until the answer finishes (the composer's follow-up box appears) or 75 s pass.
    const deadline = Date.now() + 75_000;
    while (Date.now() < deadline) {
      const done = await rec.page.locator('text="Copy answer"').count();
      if (done > 0) break;
      await rec.wait(500);
    }
    rec.mark("answered");
    await rec.wait(2500);
    await rec.stop();
  },

  /**
   * On the finished run: hover the [3] chip (Schade 2024), wait for the preview, click Inspect, read the
   * cited passage, then close the panel and open evidence [1] to read its table. One take, so the film
   * can run the passage and the table as a single continuous shot rather than cutting between them.
   */
  async verify(rec) {
    await rec.page.goto(`http://127.0.0.1:3000/search/${QS_RUN}`, { waitUntil: "load" });
    await rec.wait(3000);
    await collapseSidebar(rec);
    const chip = rec.page.locator('button[aria-label="3 Schade 2024"]').first();
    await rec.measure("answer", ["among 1806 PROTACs, only 15%", "1806", "15%"]);
    await rec.start();
    await rec.move(760, 640, 10);
    await rec.wait(800);
    rec.mark("approach");
    await rec.moveTo(chip, 1100);
    rec.mark("hover");
    await rec.wait(900);
    await rec.measure("hover", ["Schade 2024"]);
    await rec.wait(900);
    // Straight up into the card first: it closes 200 ms after the pointer leaves the chip.
    const chipBox = await chip.boundingBox();
    await rec.move(chipBox.x + chipBox.width / 2, chipBox.y - 26, 110);
    const inspect = rec.page.locator('[role="tooltip"] button').first();
    await rec.moveTo(inspect, 600);
    await rec.wait(250);
    rec.mark("click");
    await rec.click();
    await rec.wait(1600);
    // The chip's Inspect focuses the evidence card on the right; that card's Inspect opens the passage.
    rec.mark("card");
    // The focused card itself opens on click (its "Inspect" label only shows on hover).
    const target = rec.page.locator("article.ring-accent-soft").first();
    await rec.moveTo(target, 900, 0, -60);
    await rec.wait(300);
    rec.mark("open");
    await rec.click();
    await rec.wait(2400);
    rec.mark("panel");
    await rec.measure("panelOpen", ["Abstract", "Cited passage", "Page 1"]);
    await rec.move(1010, 590, 800);
    await rec.wait(500);
    // Bring the cited sentence ("only 15% of the 1806 PROTACs") up from the panel's bottom edge.
    rec.mark("scroll");
    await rec.scroll(260, 1100);
    rec.mark("settled");
    await rec.measure("passage", [
      "A seminal statistical analysis found rat oral bioavailabilities of ≥25% for only 15% of the 1806 PROTACs synthesized and studied at oral doses up to 30 mg/kg.",
      "1806",
      "15%",
      "Abstract",
      "Cited passage",
      "Page 1",
    ]);
    await rec.wait(2200);

    // Same window, on to the table: close the panel, then open the table card (evidence [1]).
    rec.mark("leave");
    await rec.scroll(-260, 700);
    const close = rec.page.locator('button[aria-label="Close"], [role="dialog"] button').first();
    if ((await close.count()) > 0) {
      await rec.moveTo(close, 700);
      await rec.click();
    } else {
      await rec.page.keyboard.press("Escape");
    }
    await rec.wait(900);
    rec.mark("toTable");
    // The evidence list is virtualized, so card [1] is only in the DOM once the list is near its top.
    await rec.move(1060, 420, 600);
    await rec.scroll(-1400, 1100);
    await rec.wait(700);
    const tableCard = rec.page.locator("article", { hasText: "Faryal 2026" }).first();
    await rec.moveTo(tableCard, 1000, 0, -40);
    await rec.wait(400);
    rec.mark("openTable");
    await rec.click();
    await rec.wait(2200);
    rec.mark("tablePanel");
    await rec.move(1010, 600, 800);
    await rec.wait(600);
    rec.mark("tableScroll");
    await rec.scroll(380, 1500);
    rec.mark("tableSettled");
    await rec.measure("table", ["Table 5.", "ARV-471", "Phase III"]);
    await rec.wait(2600);
    await rec.stop();
  },

  /**
   * A finished Deep Research report (DR_RUN): its header, a slow scroll through the opening, then a jump
   * to the first table and the first diagram, then the reference list with trial and FDA records.
   */
  async report(rec) {
    await rec.page.goto(`http://127.0.0.1:3000/dr/${DR_RUN}`, { waitUntil: "load" });
    await rec.wait(4500);
    await collapseSidebar(rec);
    // The report's own scroller (an outer overflow-y-auto wraps it without scrolling).
    const scroller = rec.page.locator("div.overflow-y-auto.px-4").first();
    const offsets = await scroller.evaluate((el) => {
      const base = el.getBoundingClientRect().top - el.scrollTop;
      const top = (node) => (node == null ? null : node.getBoundingClientRect().top - base);
      // The widest tables scroll sideways in their column, so the shot takes the first one that fits
      // whole: here Table 3, the E3-ligand landscape with its documented oral evidence.
      const tables = [...el.querySelectorAll("table")];
      const fits = tables.find(
        (table) => table.scrollWidth <= (table.parentElement?.clientWidth ?? 0) + 1 && table.querySelectorAll("thead th").length <= 4,
      );
      // The reference list opens with papers; the shot wants the run of trial and label records, so it
      // aims at the Drugs@FDA entry that the ClinicalTrials.gov ones follow.
      const refEntries = [...el.querySelectorAll("*")].filter((node) => {
        const text = node.textContent ?? "";
        return node.childElementCount <= 6 && text.length < 600 && /^\s*\[65\]\s*Drugs@FDA/u.test(text);
      });
      return {
        table: top(fits ?? tables[0]),
        figure: top(el.querySelector("svg[id^='mermaid'], figure, .mermaid")),
        refs: top(refEntries[refEntries.length - 1] ?? el.querySelector("#references, [id*='reference']")),
      };
    });
    rec.mark(`offsets ${JSON.stringify(offsets)}`);
    await rec.start();
    await rec.move(860, 520, 10);
    await rec.wait(1600);
    rec.mark("read");
    await rec.scroll(900, 5200);
    await rec.wait(400);
    const jump = async (label, y, pad = 90) => {
      if (y == null) return;
      await scroller.evaluate((el, [to, top]) => el.scrollTo({ top: to - top, behavior: "instant" }), [y, pad]);
      await rec.wait(700);
      rec.mark(label);
      await rec.scroll(180, 2200);
      await rec.wait(900);
    };
    await jump("table", offsets.table);
    await rec.measure("table", ["Table 3.", "CRBN glutarimide"]);
    await jump("figure", offsets.figure);
    await rec.measure("figure", ["Figure 1.", "The chameleonic equilibrium"]);
    await jump("refs", offsets.refs, 220);
    await rec.measure("refs", ["Drugs@FDA", "ClinicalTrials.gov", "NCT05067140"]);
    rec.mark("end");
    await rec.wait(600);
    await rec.stop();
  },

  /** Open a table passage: evidence [1] (Faryal 2026, Table 5) in the source panel. */
  async table(rec) {
    await rec.page.goto(`http://127.0.0.1:3000/search/${QS_RUN}`, { waitUntil: "load" });
    await rec.wait(3000);
    await collapseSidebar(rec);
    const card = rec.page.locator("article", { hasText: "Faryal 2026" }).first();
    await rec.start();
    await rec.move(1000, 700, 10);
    await rec.wait(600);
    rec.mark("approach");
    await rec.moveTo(card, 900, 0, -40);
    await rec.wait(400);
    rec.mark("open");
    await rec.click();
    await rec.wait(2200);
    rec.mark("panel");
    await rec.move(1010, 600, 800);
    await rec.wait(800);
    rec.mark("scroll");
    await rec.scroll(380, 1600);
    rec.mark("settled");
    await rec.measure("table", ["Table 5.", "ARV-471", "Phase III"]);
    await rec.wait(2500);
    await rec.stop();
  },

  /** Filter the finished Quick Search evidence panel by Research gap (15) and inspect a highlighted gap. */
  async gaps(rec) {
    await rec.page.goto(`http://127.0.0.1:3000/search/${QS_RUN}`, { waitUntil: "load" });
    await rec.wait(3000);
    await collapseSidebar(rec);
    const gapBtn = rec.page.locator('button:has-text("Research gap")').first();
    await rec.start();
    await rec.move(900, 420, 10);
    await rec.wait(500);
    rec.mark("approachGap");
    await rec.moveTo(gapBtn, 750);
    await rec.wait(250);
    rec.mark("clickGap");
    await rec.click();
    await rec.wait(1200);
    rec.mark("filtered");
    const firstCard = rec.page.locator("article").first();
    await rec.moveTo(firstCard, 700, 0, -30);
    await rec.wait(250);
    rec.mark("openGapCard");
    await rec.click();
    await rec.wait(1800);
    rec.mark("panelOpen");
    await rec.move(1010, 560, 500);
    await rec.scroll(220, 1000);
    rec.mark("settled");
    await rec.wait(1400);
    await rec.stop();
  },

  /** From the finished Deep Research report, switch to Research notes and scroll through agent handoffs. */
  async notes(rec) {
    await rec.page.goto(`http://127.0.0.1:3000/dr/${DR_RUN}`, { waitUntil: "load" });
    await rec.wait(4000);
    await collapseSidebar(rec);
    const notesBtn = rec.page.locator('button:has-text("Research notes")').first();
    await rec.start();
    await rec.move(720, 260, 10);
    await rec.wait(450);
    rec.mark("approachNotes");
    await rec.moveTo(notesBtn, 700);
    await rec.wait(250);
    rec.mark("clickNotes");
    await rec.click();
    await rec.wait(1400);
    rec.mark("notesOpen");
    await rec.move(680, 460, 500);
    await rec.scroll(520, 2400);
    rec.mark("scrolled");
    await rec.wait(1200);
    await rec.stop();
  },

  /** In the follow-up composer of QS_RUN, type @Schade to pop open the library picker and pin the paper. */
  async mention(rec) {
    await rec.page.goto(`http://127.0.0.1:3000/search/${QS_RUN}`, { waitUntil: "load" });
    await rec.wait(3000);
    await collapseSidebar(rec);
    const input = rec.page.locator('textarea[placeholder*="follow-up"], textarea[placeholder*="@"], input[placeholder*="@"]').first();
    await rec.start();
    await rec.move(420, 560, 10);
    await rec.wait(400);
    rec.mark("approachInput");
    await rec.moveTo(input, 600, -140, 0);
    await rec.click();
    await rec.wait(250);
    rec.mark("typeMention");
    await rec.type("Compare ", 26);
    await rec.type("@Schade", 55);
    await rec.wait(900);
    rec.mark("menuOpen");
    await rec.page.keyboard.press("Enter");
    await rec.wait(300);
    rec.mark("pinned");
    await rec.type(" with VHL degraders", 28);
    await rec.wait(1200);
    await rec.stop();
  },
};
