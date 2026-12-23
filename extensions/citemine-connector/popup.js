const $ = (id) => document.getElementById(id);
const send = async (message) => {
  const r = await chrome.runtime.sendMessage(message);
  if (r.error) throw Object.assign(new Error(r.error), { status: r.status });
  return r.value;
};
let currentTab, jobId;
let connected = false, eligible = false, busy = false, active = false;
let checking = false, updating = false, librariesLoaded = false;
function controls() {
  $("ingest").disabled = !connected || !eligible || !$("library").value || busy || active;
  $("library").disabled = !connected || busy || active;
  $("save-label").textContent = busy || active ? "正在保存…" : "保存到文献库";
}
function connection(label, tone, note = "") {
  $("status").textContent = label;
  $("refresh").setAttribute("aria-label", label + "，重新检查连接");
  $("refresh").dataset.tone = tone;
  $("connection-note").textContent = note;
  $("connection-note").hidden = !note;
  controls();
}
function notice(label, detail = "", tone = "neutral") {
  $("job-panel").hidden = false;
  $("job-panel").dataset.tone = tone;
  $("job-label").textContent = label;
  $("job").textContent = detail;
  $("cancel").hidden = !active;
}
async function status() {
  if (checking) return;
  checking = true;
  try {
    const r = await send({ type: "status" });
    connected = r.connected && r.paired;
    if (!r.paired) {
      connection("需要配对", "neutral", "连接远程服务请在下方连接设置中输入配对码。");
      $("pairing").open = true;
      return;
    }
    if (!connected) {
      connection("连接中", "neutral", "正在等待与 CiteMine 建立连接…");
      return;
    }
    if (!librariesLoaded) {
      const libs = await send({ type: "libraries" });
      // CiteMine has no current library: the popup remembers the one the user last picked.
      const { library: remembered } = await chrome.storage.local.get("library");
      const selected = $("library").value || remembered;
      $("library").replaceChildren(...libs.libraries.map((l) => {
        const o = new Option(l.displayName, l.id, false, l.id === selected);
        return o;
      }));
      librariesLoaded = true;
    }
    connection("已连接", "success");
  } catch (e) {
    connected = false;
    const auth = e.status === 401 || e.status === 403;
    connection(auth ? "需重新配对" : "服务不可用", "error", auth
      ? "配对验证失败，请在连接设置中重新配对。"
      : "无法连接 CiteMine 服务。请检查服务是否启动及地址是否正确，再点击右上角重新检查。");
    if (auth) $("pairing").open = true;
  } finally { checking = false; }
}
$("refresh").onclick = () => Promise.all([status(), page()]);
$("library").onchange = () => {
  void chrome.storage.local.set({ library: $("library").value });
  controls();
};
function proxyStatus(text, tone = "muted") {
  $("proxy-status").className = tone;
  $("proxy-status").textContent = text;
  $("proxy-status").hidden = false;
}
const PRESETS = Array.isArray(globalThis.CiteMineProxyPresets) ? globalThis.CiteMineProxyPresets : [];
const KIND_PLACEHOLDERS = {
  ezproxy: "例如 example-u.idm.oclc.org",
  wengine: "例如 webvpn.cpu.edu.cn",
  subdomain: "例如 webvpn.bjmu.edu.cn",
};
let proxyMode = "preset";
let selectedPresetId = null;

function setProxyMode(mode) {
  proxyMode = mode === "custom" ? "custom" : "preset";
  $("mode-preset").setAttribute("aria-selected", String(proxyMode === "preset"));
  $("mode-custom").setAttribute("aria-selected", String(proxyMode === "custom"));
  $("preset-panel").hidden = proxyMode !== "preset";
  $("custom-panel").hidden = proxyMode !== "custom";
}
function syncCustomKindUi() {
  const kind = $("proxyKind").value;
  $("proxyHost").placeholder = KIND_PLACEHOLDERS[kind] || KIND_PLACEHOLDERS.ezproxy;
  $("wengine-advanced").hidden = kind !== "wengine";
}
function renderPresetNote(preset) {
  const note = preset?.note || "";
  $("preset-note").textContent = note;
  $("preset-note").hidden = !note;
}
function renderPresets(query = "") {
  const q = query.trim().toLowerCase();
  const filtered = q
    ? PRESETS.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.province.toLowerCase().includes(q) ||
          p.host.toLowerCase().includes(q),
      )
    : PRESETS;
  const list = $("preset-list");
  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.className = "preset-empty";
    empty.textContent = "未找到匹配高校，请切换到「自定义代理」手动填写。";
    list.replaceChildren(empty);
    return;
  }
  const nodes = filtered.map((p) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "preset-item";
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", String(p.id === selectedPresetId));
    const row = document.createElement("span");
    row.className = "preset-row";
    const name = document.createElement("span");
    name.textContent = p.name;
    const prov = document.createElement("span");
    prov.className = "preset-prov";
    prov.textContent = p.province;
    row.append(name, prov);
    const host = document.createElement("span");
    host.className = "preset-host";
    host.textContent = p.host;
    btn.append(row, host);
    btn.onclick = () => {
      selectedPresetId = p.id;
      renderPresets($("preset-search").value);
      renderPresetNote(p);
      $("proxy-status").hidden = true;
    };
    return btn;
  });
  list.replaceChildren(...nodes);
}
$("mode-preset").onclick = () => setProxyMode("preset");
$("mode-custom").onclick = () => setProxyMode("custom");
$("proxyKind").onchange = syncCustomKindUi;
$("preset-search").oninput = () => renderPresets($("preset-search").value);

// `invalid` is a saved value the worker cannot use; proxy fallback stays off until it is replaced.
function showProxy({ proxyConfig, proxyHost, invalid }) {
  const activeConfig = proxyConfig || (proxyHost ? { kind: "ezproxy", host: proxyHost } : null);
  const matchedPreset = activeConfig
    ? PRESETS.find((p) => p.id === activeConfig.presetId || (p.host === activeConfig.host && p.kind === activeConfig.kind))
    : null;
  selectedPresetId = matchedPreset ? matchedPreset.id : null;
  $("clear-proxy").hidden = !activeConfig && invalid == null;
  $("proxy-summary").textContent =
    invalid != null
      ? "已保存的值无效"
      : activeConfig
        ? matchedPreset?.name || activeConfig.label || activeConfig.host
        : "未配置代理";

  if (invalid != null) {
    setProxyMode("custom");
    $("proxyKind").value = "ezproxy";
    $("proxyHost").value = invalid;
    $("proxyKey").value = "";
    $("proxyIv").value = "";
    syncCustomKindUi();
    $("proxyHost").setAttribute("aria-invalid", "true");
    $("institution").open = true;
    proxyStatus("已保存的代理设置无效，自动代理未启用。请重新选择高校或修改自定义代理后保存，或点击「关闭代理」。", "error");
    renderPresets($("preset-search").value);
    renderPresetNote(null);
    return;
  }
  $("proxyHost").removeAttribute("aria-invalid");
  if (matchedPreset) {
    setProxyMode("preset");
    renderPresets($("preset-search").value);
    renderPresetNote(matchedPreset);
  } else if (activeConfig) {
    setProxyMode("custom");
    $("proxyKind").value = activeConfig.kind || "ezproxy";
    $("proxyHost").value = activeConfig.host || "";
    $("proxyKey").value = activeConfig.key || "";
    $("proxyIv").value = activeConfig.iv || "";
    syncCustomKindUi();
    renderPresets($("preset-search").value);
    renderPresetNote(null);
  } else {
    setProxyMode("preset");
    $("proxyKind").value = "ezproxy";
    $("proxyHost").value = "";
    $("proxyKey").value = "";
    $("proxyIv").value = "";
    syncCustomKindUi();
    renderPresets($("preset-search").value);
    renderPresetNote(null);
  }
}
async function persistProxy(proxyConfig) {
  $("save-proxy").disabled = true;
  $("clear-proxy").disabled = true;
  $("proxy-status").hidden = true;
  try {
    const saved = await send({ type: "save-proxy", proxyConfig });
    showProxy(saved);
    proxyStatus(
      saved.proxyConfig
        ? "已保存，下次获取全文时按该机构格式自动改写链接。"
        : "已关闭自动代理，仍可保存手动打开的代理页面。",
    );
  } catch (error) {
    if (proxyMode === "custom") $("proxyHost").setAttribute("aria-invalid", "true");
    proxyStatus(error.message, "error");
  } finally {
    $("save-proxy").disabled = false;
    $("clear-proxy").disabled = false;
  }
}
$("proxy-settings").onsubmit = async (event) => {
  event.preventDefault();
  if (proxyMode === "preset") {
    const preset = PRESETS.find((p) => p.id === selectedPresetId);
    if (!preset) {
      proxyStatus("请先在列表中选择一所高校，或切换到「自定义代理」。", "error");
      return;
    }
    await persistProxy({
      kind: preset.kind,
      host: preset.host,
      ...(preset.key ? { key: preset.key } : {}),
      ...(preset.iv ? { iv: preset.iv } : {}),
      presetId: preset.id,
      label: preset.name,
    });
    return;
  }
  const host = $("proxyHost").value.trim();
  if (!host) {
    await persistProxy(null);
    return;
  }
  const kind = $("proxyKind").value;
  await persistProxy({
    kind,
    host,
    ...(kind === "wengine" && $("proxyKey").value ? { key: $("proxyKey").value } : {}),
    ...(kind === "wengine" && $("proxyIv").value ? { iv: $("proxyIv").value } : {}),
  });
};
$("clear-proxy").onclick = () => persistProxy(null);
$("pair").onclick = async () => {
  $("pair").disabled = true;
  $("pair-error").hidden = true;
  try {
    const paired = await send({ type: "pair", server: $("server").value, code: $("code").value });
    if (paired?.server) $("server").value = paired.server;
    $("code").value = "";
    $("pairing").open = false;
    librariesLoaded = false;
    await status();
  } catch (e) {
    $("pair-error").textContent = e.message;
    $("pair-error").hidden = false;
  } finally { $("pair").disabled = false; }
};
async function save() {
  if (busy || active || !eligible || !connected) return;
  busy = true;
  controls();
  notice("准备保存", "进度会持续显示在原论文页右下角；弹窗关闭后任务仍会继续。");
  try {
    const r = await send({ type: "save", tabId: currentTab.id, libraryId: $("library").value });
    jobId = r.id;
    active = true;
    await update();
  } catch (e) {
    notice("未能开始保存", e.message, "error");
    void status();
  } finally { busy = false; controls(); }
}
$("ingest").onclick = save;
$("cancel").onclick = async () => {
  try { await send({ type: "cancel", id: jobId }); await update(); }
  catch (e) { notice("取消未完成", e.message, "error"); }
};
async function update() {
  if (!jobId || updating) return;
  updating = true;
  const id = jobId;
  try {
    const j = await send({ type: "job", id });
    if (jobId !== id) return;
    active = ["downloading", "ingesting"].includes(j.state);
    const labels = {
      downloading: "正在获取全文", ingesting: "正在解析并入库",
      done: j.result?.some((r) => r.status === "duplicate") ? "文献库已收录，已复用已有记录" : "已保存到文献库",
      "abstract-only": "仅摘要 · 正文未入库",
      failed: "保存失败", cancelled: "已取消保存",
    };
    const tone = j.state === "done" ? "success" : j.state === "failed" ? "error"
      : j.state === "abstract-only" ? "warning" : "neutral";
    notice(labels[j.state] || j.state, [j.title, j.error].filter(Boolean).join("\n"), tone);
  } catch (e) {
    if (jobId !== id) return;
    if (e.status === 404) {
      // Import jobs live in daemon memory; browser storage survives a restart.
      // Only forget this stale pointer, never a newer job or the pairing token.
      jobId = undefined;
      active = false;
      const saved = await chrome.storage.local.get("lastJob");
      if (saved.lastJob === id) await chrome.storage.local.remove("lastJob");
      notice("历史任务记录已过期", "服务重启或记录过期后，旧进度不再可查。已入库的论文不受影响；未完成的保存可重新发起。");
    } else {
      notice("暂时无法读取保存进度", "正在重新检查连接。连接恢复后可继续查看。", "warning");
      void status();
    }
  } finally { updating = false; controls(); }
}
async function page() {
  [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  eligible = !!currentTab?.url?.startsWith("https://");
  $("title").textContent = currentTab?.title || "尚未打开论文页面";
  $("site").textContent = eligible ? new URL(currentTab.url).hostname.replace(/^www\./, "") : "浏览器页面";
  if (!eligible) {
    $("article-note").textContent = "请切换到论文详情页后再打开插件。";
    controls();
    return;
  }
  try {
    const article = await send({ type: "preview", tabId: currentTab.id });
    $("title").textContent = article.title || currentTab.title;
    $("article-note").textContent = article.doi ? "DOI · " + article.doi
      : article.pdfUrl ? "已识别 PDF 链接" : "未识别到论文元数据，保存时将尝试获取全文。";
  } catch (e) {
    eligible = false;
    $("article-note").textContent = "无法读取此页面。请检查浏览器是否暂停了此网站的扩展权限，并刷新论文页。";
    $("article-note").title = e.message;
  }
  controls();
}
(async () => {
  $("version").textContent = "v" + chrome.runtime.getManifest().version;
  const saved = await chrome.storage.local.get(["server", "lastJob"]);
  if (saved.server) $("server").value = saved.server;
  showProxy(await send({ type: "proxy-settings" }));
  jobId = saved.lastJob;
  active = !!jobId;
  await Promise.all([status(), page()]);
  await update();
  setInterval(() => { if (active) void update(); }, 1500);
  setInterval(status, 10000);
})().catch((e) => notice("插件初始化失败", e.message, "error"));
