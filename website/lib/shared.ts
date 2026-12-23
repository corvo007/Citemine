export const appName = "CiteMine";
export const docsRoute = "/docs";

export const gitConfig = {
  user: "corvo007",
  repo: "Citemine",
  branch: "main",
};

export const githubUrl = `https://github.com/${gitConfig.user}/${gitConfig.repo}`;
export const releasesUrl = `${githubUrl}/releases`;
export const latestReleaseUrl = `${releasesUrl}/latest`;
export const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, "") ?? "";

export function toSiteUrl(path: string): string {
  return siteUrl ? `${siteUrl}${path}` : path;
}
