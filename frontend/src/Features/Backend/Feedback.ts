import type { DaemonDiagnosticsExport } from "@/Types/Daemon";

export const GITHUB_ISSUES_NEW_URL = "https://github.com/corvo007/Citemine/issues/new";

function buildBody(bundle: Pick<DaemonDiagnosticsExport, "environment" | "fileName">, isZh: boolean): string {
  const { environment, fileName } = bundle;
  const metaParts = [
    ...(environment.commitHash != null ? [environment.commitHash] : []),
    environment.runtimeMode,
    ...(environment.build != null ? [`build ${environment.build}`] : []),
  ];
  const versionLine = `${environment.version} (${metaParts.join(", ")})`;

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
        `> 提交前请先查阅刚才导出的诊断文件 \`${fileName}\`，确认不含敏感或不宜公开的信息，随后拖入此输入框作为附件上传。`,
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
        `> Please review the exported diagnostic file \`${fileName}\` before attaching it to ensure it contains no sensitive information, then drag it into this box to upload.`,
      ];

  return lines.join("\n");
}

/**
 * A pre-filled GitHub New Issue URL with the environment and a request to attach the exported file.
 * Log lines stay in that file: the URL reaches GitHub as soon as the tab opens, before the user has
 * looked at anything, while the file is posted only after the user reviews and attaches it.
 */
export function buildGitHubIssueUrl(
  bundle: Pick<DaemonDiagnosticsExport, "environment" | "fileName">,
  language: string,
): string {
  const params = new URLSearchParams({ body: buildBody(bundle, language.startsWith("zh")) });
  return `${GITHUB_ISSUES_NEW_URL}?${params.toString()}`;
}
