import { app, net } from 'electron';
import type { UpdateCheckResult } from '../shared/types';

const REPO_OWNER = 'theshubzworld';
const REPO_NAME = 'RecordME';
const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
const RELEASES_PAGE = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases`;

let cachedResult: UpdateCheckResult | null = null;
let lastCheckedMs = 0;

function parseSemver(v: string): [number, number, number] {
  const clean = (v || '').trim().replace(/^v/i, '').split('-')[0];
  const parts = clean.split('.').map((n) => parseInt(n, 10) || 0);
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

export function isVersionNewer(latest: string, current: string): boolean {
  const a = parseSemver(latest);
  const b = parseSemver(current);
  for (let i = 0; i < 3; i++) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return false;
}

export function isAllowedExternalReleaseUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === 'github.com') {
      const p = parsed.pathname.toLowerCase();
      return p === `/${REPO_OWNER.toLowerCase()}` || p.startsWith(`/${REPO_OWNER.toLowerCase()}/`);
    }
    if (host === 'theshubzworld.github.io') {
      return parsed.pathname.toLowerCase().startsWith(`/${REPO_NAME.toLowerCase()}`);
    }
    if (host === 'theinstadna.com' || host === 'www.theinstadna.com') {
      return true;
    }
    if (host === 'instagram.com' || host === 'www.instagram.com') {
      const p = parsed.pathname.toLowerCase().replace(/\/+$/, '');
      return p === '/theinstadna' || p === '/shubz.ai.labs';
    }
    if (host === 'objects.githubusercontent.com' || host === 'release-assets.githubusercontent.com') {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function checkForGitHubUpdate(force = false): Promise<UpdateCheckResult> {
  const currentVersion = app.getVersion();
  const now = Date.now();
  if (!force && cachedResult && now - lastCheckedMs < 10 * 60 * 1000) {
    return cachedResult;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await net.fetch(LATEST_RELEASE_API, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `Recordme/${currentVersion}`,
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      return {
        ok: false,
        currentVersion,
        latestVersion: currentVersion,
        hasUpdate: false,
        releaseUrl: RELEASES_PAGE,
        downloadUrl: null,
        releaseName: '',
        notes: '',
        publishedAt: null,
        checkedAt: new Date().toISOString(),
        error: res.status === 403 ? 'GitHub API rate limit reached — try again shortly.' : `HTTP ${res.status}`,
      };
    }

    const data = (await res.json()) as {
      tag_name?: string;
      name?: string;
      body?: string;
      html_url?: string;
      published_at?: string;
      assets?: { name?: string; browser_download_url?: string }[];
    };

    const latestVersion = (data.tag_name || '').replace(/^v/i, '').trim() || currentVersion;
    const hasUpdate = isVersionNewer(latestVersion, currentVersion);
    const exeAsset = (data.assets || []).find(
      (a) => typeof a.name === 'string' && /\.exe$/i.test(a.name) && typeof a.browser_download_url === 'string'
    );

    const result: UpdateCheckResult = {
      ok: true,
      currentVersion,
      latestVersion,
      hasUpdate,
      releaseUrl: data.html_url || RELEASES_PAGE,
      downloadUrl: exeAsset?.browser_download_url || null,
      releaseName: data.name || `Recordme Studio v${latestVersion}`,
      notes: (data.body || '').trim(),
      publishedAt: data.published_at || null,
      checkedAt: new Date().toISOString(),
    };

    cachedResult = result;
    lastCheckedMs = now;
    return result;
  } catch (err) {
    clearTimeout(timer);
    return {
      ok: false,
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      releaseUrl: RELEASES_PAGE,
      downloadUrl: null,
      releaseName: '',
      notes: '',
      publishedAt: null,
      checkedAt: new Date().toISOString(),
      error: err instanceof Error ? err.message : 'Unable to reach GitHub Releases',
    };
  }
}
