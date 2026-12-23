import pkg from '../../package.json';

export const APP_VERSION: string = pkg.version;
export const RELEASES_PAGE_URL = 'https://github.com/Timon2306/dobot-forge/releases';

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
}

function parseSemver(v: string): [number, number, number] {
  const clean = v.trim().replace(/^v/i, '');
  const parts = clean.split('.').map((n) => parseInt(n, 10) || 0);
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

export function isNewerVersion(latest: string, current: string): boolean {
  const [a1, a2, a3] = parseSemver(latest);
  const [b1, b2, b3] = parseSemver(current);
  if (a1 !== b1) return a1 > b1;
  if (a2 !== b2) return a2 > b2;
  return a3 > b3;
}

export async function checkForUpdates(): Promise<UpdateInfo> {
  const resp = await fetch(
    'https://api.github.com/repos/Timon2306/dobot-forge/releases/latest',
    {
      headers: { Accept: 'application/vnd.github+json' },
      cache: 'no-store',
    },
  );
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`);
  }
  const data = (await resp.json()) as { tag_name?: string; html_url?: string };
  const latestVersion = (data.tag_name ?? APP_VERSION).replace(/^v/i, '');
  return {
    currentVersion: APP_VERSION,
    latestVersion,
    hasUpdate: isNewerVersion(latestVersion, APP_VERSION),
    releaseUrl: data.html_url || RELEASES_PAGE_URL,
  };
}
