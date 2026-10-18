const $ = (id) => document.getElementById(id);
const send = async (message) => {
  const r = await chrome.runtime.sendMessage(message);
  if (r.error) throw new Error(r.error);
  return r.value;
};
let currentTab, jobId;
async function status() {
  try {
    const r = await send({ type: "status" });
    $("status").textContent = r.connected ? "已连接本机 CiteMine" : "等待连接";
    const libs = await send({ type: "libraries" });
    $("library").replaceChildren(
      ...libs.libraries.map((l) => {
        const o = document.createElement("option");
        o.value = l.id;
        o.textContent = l.displayName;
        o.selected = l.id === libs.currentLibrary;
        return o;
      }),
    );
  } catch (e) {
    $("status").textContent = e.message;
    $("pairing").open = true;
  }
}
$("pair").onclick = async () => {
  try {
    await send({ type: "pair", server: $("server").value, code: $("code").value });
    $("code").value = "";
    $("pairing").open = false;
    await status();
  } catch (e) {
    $("status").textContent = e.message;
  }
};
async function save() {
  try {
    if (!currentTab?.url?.startsWith("https://")) throw new Error("请在论文正文网页上打开插件");
    const r = await send({ type: "save", tabId: currentTab.id, libraryId: $("library").value });
    jobId = r.id;
    await update();
  } catch (e) {
    $("job").textContent = e.message;
  }
}
$("ingest").onclick = save;
$("cancel").onclick = () => send({ type: "cancel", id: jobId });
async function update() {
  if (!jobId) return;
  try {
    const j = await send({ type: "job", id: jobId });
    const labels = {
      downloading: "正在获取全文…",
      ingesting: "正在入库…",
      done: "已保存到文献库",
      "abstract-only": "正文不足，已标记为仅摘要",
      failed: "入库失败",
      cancelled: "已取消",
    };
    $("job").textContent = [labels[j.state] || j.state, j.title, j.error].filter(Boolean).join("\n");
    $("cancel").hidden = !["downloading", "ingesting"].includes(j.state);
  } catch (e) {
    $("job").textContent = e.message;
  }
}
(async () => {
  [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  $("title").textContent = currentTab?.title || "";
  const saved = await chrome.storage.local.get(["server", "lastJob"]);
  if (saved.server) $("server").value = saved.server;
  jobId = saved.lastJob;
  await status();
  await update();
  setInterval(update, 1000);
})();
