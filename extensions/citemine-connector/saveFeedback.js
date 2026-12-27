// Save progress belongs to the worker: publisher windows can close the popup.
const CiteMineSaveFeedback = (() => {
  let watching = false;
  function showOnPage(view) {
    const id = "citemine-save-feedback";
    let host = document.getElementById(id);
    if (!host) {
      host = document.createElement("div"); host.id = id;
      host.style.cssText = "position:fixed;right:24px;bottom:24px;z-index:2147483647;width:min(340px,calc(100vw - 48px));";
      const root = host.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = `:host{all:initial}article{font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#202a32;background:#fff;border:1px solid #dce5e1;border-radius:12px;padding:16px;box-shadow:0 8px 32px #172c2429}header{display:flex;align-items:center;justify-content:space-between;color:#75827c;font-size:11px;margin-bottom:8px}button{border:0;background:none;cursor:pointer;color:#75827c;font:20px/1 system-ui;padding:0 2px}strong{display:block;font-size:14px;color:#23695a}p{margin:7px 0 0;overflow-wrap:anywhere;font-size:12px;color:#65716b;max-height:100px;overflow:auto}.error{color:#ad4141}`;
      const card = document.createElement("article"); card.setAttribute("role", "status");
      card.setAttribute("aria-live", "polite");
      const header = document.createElement("header"); header.textContent = "CiteMine · 文献保存";
      const close = document.createElement("button"); close.textContent = "×";
      close.setAttribute("aria-label", "关闭保存提示");
      close.onclick = () => { host.dataset.dismissed = host.dataset.job; host.hidden = true; };
      header.append(close);
      card.append(header, document.createElement("strong"), document.createElement("p"));
      root.append(style, card); document.documentElement.append(host);
    }
    if (host.dataset.dismissed === view.id) return;
    host.hidden = false; host.dataset.job = view.id;
    host.shadowRoot.querySelector("strong").textContent = view.label;
    host.shadowRoot.querySelector("strong").className = view.tone === "error" ? "error" : "";
    host.shadowRoot.querySelector("p").textContent = view.detail || "";
  }
  async function publish(view) {
    try {
      await chrome.action.setBadgeText({ text: view.badge });
      await chrome.action.setBadgeBackgroundColor({ color: view.tone === "error" ? "#ad4141" : "#23695a" });
      await chrome.action.setTitle({ title: "CiteMine · " + view.label });
      if (Number.isInteger(view.tabId)) await chrome.scripting.executeScript({
        target: { tabId: view.tabId }, func: showOnPage, args: [view],
      });
    } catch (e) { console.debug("CiteMine feedback unavailable:", e.message); }
  }
  async function watch() {
    if (watching) return;
    watching = true;
    let previous = "";
    try {
      while (true) {
        const { saveFeedback: saved } = await chrome.storage.local.get("saveFeedback");
        if (!saved?.active) return;
        let job;
        try { job = await api("/jobs/" + encodeURIComponent(saved.id)); }
        catch (error) {
          const expired = error.status === 404;
          await publish({ ...saved, badge: "!", tone: "error", label: expired ? "保存记录已过期" : "连接中断，等待恢复",
            detail: expired ? "服务可能已重启，请检查文献库后重试。" : "后台将在连接恢复后继续查询保存结果。" });
          if (expired) await chrome.storage.local.set({ saveFeedback: { ...saved, active: false } });
          return; // The existing alarm retries after transient service failures.
        }
        const latest = await chrome.storage.local.get("saveFeedback");
        if (latest.saveFeedback?.id !== saved.id) continue;
        const active = ["downloading", "ingesting"].includes(job.state);
        const duplicate = job.result?.some((r) => r.status === "duplicate");
        const labels = { downloading: "正在获取全文…", ingesting: "正在解析并入库…",
          done: duplicate ? "文献库已收录，已复用已有记录" : "已保存到文献库",
          "abstract-only": "仅摘要 · 正文未入库", failed: "保存失败", cancelled: "保存已取消" };
        const view = { ...saved, active, state: job.state, label: labels[job.state] || job.state,
          detail: [job.title, job.error].filter(Boolean).join("\n"),
          tone: job.state === "failed" ? "error" : "success",
          badge: active ? "…" : job.state === "done" ? "✓" : "!" };
        const signature = JSON.stringify(view);
        if (signature !== previous) { await publish(view); previous = signature; }
        await chrome.storage.local.set({ saveFeedback: view });
        if (!active) return;
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    } catch (e) { console.warn("CiteMine save tracking:", e.message); }
    finally { watching = false; }
  }
  async function start(job, tabId) {
    await chrome.storage.local.set({ saveFeedback: { id: job.id, tabId, active: true } });
    void watch();
  }
  return { publish, start, watch };
})();
