import type { DaemonDiagnosticsExport } from "@/Types/Daemon";

export const GITHUB_ISSUES_NEW_URL = "https://github.com/corvo007/Citemine/issues/new";

const MAX_RECENT_ERRORS_CHARS = 1400;
/** Keep the encoded issue URL well below GitHub & login-redirect URI limits. */
const MAX_GITHUB_ISSUE_URL_CHARS = 5500;

/** Trim a string from the end by Unicode code points so UTF-16 surrogate pairs are never split. */
function takeTailCodePoints(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const points = Array.from(text);
  const kept: string[] = [];
  let length = 0;
  for (let i = points.length - 1; i >= 0; i -= 1) {
    const ch = points[i];
    if (ch == null) continue;
    if (length + ch.length > maxChars) break;
    kept.push(ch);
    length += ch.length;
  }
  return kept.reverse().join("");
}

function formatRecentErrors(lines: readonly string[], maxChars: number): string {
  if (maxChars <= 0) return "";
  const cleaned = lines.map((line) => line.trim()).filter((line) => line.length > 0);
  if (cleaned.length === 0) return "";

  const kept: string[] = [];
  let total = 0;
  let truncated = false;

  for (let i = cleaned.length - 1; i >= 0; i -= 1) {
    const line = cleaned[i];
    if (line == null) continue;
    const sep = kept.length > 0 ? 1 : 0;
    if (total + sep + line.length <= maxChars) {
      kept.push(line);
      total += sep + line.length;
    } else {
      truncated = true;
      if (kept.length === 0) {
        kept.push(takeTailCodePoints(line, Math.max(0, maxChars - 2)));
      }
      break;
    }
  }

  const body = kept.reverse().join("\n").trim();
  if (body.length === 0) return "";
  return truncated ? `…\n${body}` : body;
}

/** Pick a backtick fence strictly longer than any backtick run inside `content`. */
function markdownFenceFor(content: string): string {
  let maxRun = 0;
  for (const match of content.matchAll(/`+/g)) {
    if (match[0].length > maxRun) maxRun = match[0].length;
  }
  return "`".repeat(Math.max(3, maxRun + 1));
}

function buildBody(bundle: DaemonDiagnosticsExport, isZh: boolean, errorSnippet: string): string {
  const { environment, fileName } = bundle;
  const metaParts = [
    ...(environment.commitHash != null ? [environment.commitHash] : []),
    environment.runtimeMode,
    ...(environment.build != null ? [`build ${environment.build}`] : []),
  ];
  const versionLine = `${environment.version} (${metaParts.join(", ")})`;
  const fence = errorSnippet.length > 0 ? markdownFenceFor(errorSnippet) : "```";

  const lines = isZh
    ? [
        "### 问题描述",
        "<!-- 请简要说明遇到了什么问题，以及复现步骤 -->",
        "",
        "### 运行环境",
        `- CiteMine 版本：\`${versionLine}\``,
        `- 系统：\`${environment.platform} ${environment.arch}\`（OS \`${environment.osRelease}\`）`,
        `- Node：\`${environment.nodeVersion}\``,
        "",
        "### 诊断日志",
        `> 请将刚才自动导出的脱敏日志文件 \`${fileName}\` 直接拖入此输入框作为附件上传。`,
        ...(errorSnippet.length > 0
          ? ["", "<details>", "<summary>近期告警 / 错误摘要（已脱敏）</summary>", "", `${fence}text`, errorSnippet, fence, "</details>"]
          : []),
      ]
    : [
        "### Problem description",
        "<!-- Briefly describe what happened and steps to reproduce -->",
        "",
        "### Environment",
        `- CiteMine version: \`${versionLine}\``,
        `- OS: \`${environment.platform} ${environment.arch}\` (OS \`${environment.osRelease}\`)`,
        `- Node: \`${environment.nodeVersion}\``,
        "",
        "### Diagnostic logs",
        `> Please drag and drop the exported redacted log file \`${fileName}\` into this box to attach it.`,
        ...(errorSnippet.length > 0
          ? ["", "<details>", "<summary>Recent warnings / errors (redacted)</summary>", "", `${fence}text`, errorSnippet, fence, "</details>"]
          : []),
      ];

  return lines.join("\n");
}

/**
 * Builds a pre-filled GitHub New Issue URL containing environment metadata, a recent redacted
 * error snippet, and instructions to drag-and-drop the exported diagnostic file.
 */
export function buildGitHubIssueUrl(bundle: DaemonDiagnosticsExport, language: string): string {
  const isZh = language.startsWith("zh");
  let budget = MAX_RECENT_ERRORS_CHARS;

  while (true) {
    const snippet = formatRecentErrors(bundle.recentErrors, budget);
    const params = new URLSearchParams({ body: buildBody(bundle, isZh, snippet) });
    const url = `${GITHUB_ISSUES_NEW_URL}?${params.toString()}`;
    if (url.length <= MAX_GITHUB_ISSUE_URL_CHARS || budget === 0) return url;
    budget = budget <= 120 ? 0 : Math.floor(budget * 0.6);
  }
}
