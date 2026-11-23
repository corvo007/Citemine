import type { ShellLanguage } from "./menu.js";

const TEXT = {
  zh: { title: "正在启动 CiteMine…", hint: "第一次打开要准备本地组件，可能要半分钟左右。" },
  en: { title: "Starting CiteMine…", hint: "The first launch prepares local components and can take about half a minute." },
} as const;

/**
 * What the window shows while the bundled service starts (seconds on a first launch), so opening the app
 * answers at once. A static data: page with no script; colors are the page's paper / ink / accent tokens.
 */
export function loadingPage(language: ShellLanguage): string {
  const text = TEXT[language];
  const html = `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>CiteMine</title>
<style>
  :root { color-scheme: light dark; --paper: #f6f5f1; --ink: #181817; --muted: #6b6963; --line: #e2dfd7; --accent: #1d56d8; }
  @media (prefers-color-scheme: dark) {
    :root { --paper: #131416; --ink: #eceae4; --muted: #949189; --line: #2b2d32; --accent: #6b9cff; }
  }
  html, body { height: 100%; margin: 0; }
  body {
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px;
    background: var(--paper); color: var(--ink); cursor: progress; user-select: none;
    font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC",
      "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif;
  }
  .spinner {
    width: 28px; height: 28px; border-radius: 50%;
    border: 3px solid var(--line); border-top-color: var(--accent);
    animation: spin 0.9s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  h1 { margin: 6px 0 0; font-size: 16px; font-weight: 600; }
  p { margin: 0; font-size: 13px; color: var(--muted); }
</style>
</head>
<body>
  <div class="spinner" role="progressbar" aria-label="${text.title}"></div>
  <h1>${text.title}</h1>
  <p>${text.hint}</p>
</body>
</html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
