import { app, net } from 'electron';
import { createHash } from 'node:crypto';
import { createReadStream, promises as fs, readdirSync, unlinkSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import type { UpdateState, UpdateCheckResult } from '../shared/types';

const REPO_OWNER = 'theshubzworld';
const REPO_NAME = 'RecordME';
const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
const RELEASES_PAGE = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases`;

type Asset = { name: string; browser_download_url: string; size: number; digest?: string; state: string };
type Release = {
  tag_name: string; name?: string; body?: string; published_at?: string;
  prerelease?: boolean; draft?: boolean; assets?: Asset[];
};
const stableTag = /^v?\d{1,6}\.\d{1,6}\.\d{1,6}$/i;
const maxBytes = 1024 * 1024 * 1024;

function parseSemver(v: string): [number, number, number] {
  const clean = (v || '').trim().replace(/^v/i, '').split('-')[0];
  const parts = clean.split('.').map((n) => parseInt(n, 10) || 0);
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

export function isVersionNewer(latest: string, current: string): boolean {
  if (!stableTag.test(latest) || !stableTag.test(current)) return false;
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

// Only a stable, version-matched Windows setup from this repository can be staged.
// The renderer never supplies a URL, checksum or executable path.
function selectInstaller(data: Release, version: string) {
  const prefix = RELEASES_PAGE + '/download/' + data.tag_name + '/';
  return data.assets?.find(a => {
    if (typeof a.name !== 'string' || a.state !== 'uploaded') return false;
    const match = /^Recordme[ ._-]Setup[ ._-](\d+\.\d+\.\d+)\.exe$/i.exec(a.name);
    return match?.[1] === version
      && a.browser_download_url === prefix + encodeURIComponent(a.name)
      && Number.isSafeInteger(a.size) && a.size > 0 && a.size <= maxBytes
      && /^sha256:[0-9a-f]{64}$/i.test(a.digest || '');
  });
}

// Use the main process's Node fetch for manual redirects. Never forward a download
// to a host outside the release service, even if the final checksum would fail.
async function fetchInstaller(initial: string, signal: AbortSignal) {
  let url = new URL(initial);
  const hosts = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
  for (let redirects = 0; redirects <= 4; redirects++) {
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !hosts.has(url.hostname)) {
      throw new Error('Unexpected installer download address.');
    }
    const response = await fetch(url, { signal, redirect: 'manual', credentials: 'omit', cache: 'no-store' });
    if (response.status === 200 && response.body) return response.body;
    await response.body?.cancel();
    const next = response.headers.get('location');
    if (![301, 302, 303, 307, 308].includes(response.status) || !next) {
      throw new Error('Installer download failed (HTTP ' + response.status + ').');
    }
    url = new URL(next, url);
  }
  throw new Error('Too many installer redirects.');
}

const cachePath = () => path.join(app.getPath('userData'), 'updates');
const errorText = (e: unknown) => e instanceof Error ? e.message : 'Update failed. Please retry.';

export class WindowsUpdates {
  state: UpdateState = { stage: 'idle' };
  private asset?: Asset;
  private staged?: string;
  private transfer?: AbortController;

  constructor(private notify: (s: UpdateState) => void) {}

  private set(state: UpdateState) {
    this.state = state;
    this.notify(state);
  }

  async check() {
    if (['checking','downloading','ready','verifying'].includes(this.state.stage)) return;
    this.asset = undefined;
    this.set({ stage: 'checking' });
    const currentVersion = app.getVersion();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await net.fetch(LATEST_RELEASE_API, {
        signal: controller.signal, redirect: 'error', cache: 'no-store', credentials: 'omit',
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Recordme/' + currentVersion },
      });
      if (!res.ok) throw new Error([403,429].includes(res.status)
        ? 'GitHub is limiting requests. Try again later.' : 'GitHub returned HTTP ' + res.status);
      const data = await res.json() as Release;
      if (data.prerelease || data.draft || !stableTag.test(data.tag_name) || !stableTag.test(currentVersion)) {
        throw new Error('Could not verify the stable release version.');
      }
      const latestVersion = data.tag_name.replace(/^v/i, '');
      const hasUpdate = isVersionNewer(latestVersion, currentVersion);
      const asset = hasUpdate ? selectInstaller(data, latestVersion) : undefined;
      const manualReason = !app.isPackaged || process.platform !== 'win32'
        ? 'Direct installation is available in the installed Windows app.'
        : !asset ? 'No matching Windows installer with a checksum is available. See the release page.' : undefined;
      this.asset = manualReason ? undefined : asset;
      const result: UpdateCheckResult = {
        ok: true, currentVersion, latestVersion, hasUpdate,
        releaseUrl: RELEASES_PAGE + '/tag/' + data.tag_name,
        downloadUrl: this.asset?.browser_download_url || null, installerSize: this.asset?.size,
        manualReason: hasUpdate ? manualReason : undefined,
        releaseName: data.name || 'Recordme v' + latestVersion,
        notes: (data.body || '').trim(), publishedAt: data.published_at || null,
        checkedAt: new Date().toISOString(),
      };
      this.set({ stage: hasUpdate ? 'available' : 'current', result });
    } catch (err) {
      this.set({ stage: 'error', message: controller.signal.aborted
        ? 'Check timed out. Check your connection and retry.' : errorText(err) });
    } finally { clearTimeout(timer); }
  }

  cancel() { this.transfer?.abort(); }

  async download() {
    const { stage, result } = this.state;
    const asset = this.asset;
    if (stage !== 'available' || !asset || !result || this.transfer) return;
    const controller = this.transfer = new AbortController();
    let timedOut = false;
    const timeout = () => { timedOut = true; controller.abort(); };
    const timer = setTimeout(timeout, 45000);
    let dir: string | undefined;
    this.set({ stage: 'downloading', result, received: 0 });
    try {
      const stream = await fetchInstaller(asset.browser_download_url, controller.signal);
      await fs.mkdir(cachePath(), { recursive: true });
      dir = await fs.mkdtemp(path.join(cachePath(), 'setup-'));
      const partial = path.join(dir, 'installer.part');
      const file = await fs.open(partial, 'wx');
      let received = 0, percent = 0;
      const hash = createHash('sha256');
      try {
        const reader = stream.getReader();
        while (true) {
          controller.signal.throwIfAborted();
          const { value, done } = await reader.read();
          if (done) break;
          timer.refresh();
          received += value.byteLength;
          if (received > asset.size) throw new Error('Unexpected installer size.');
          hash.update(value);
          await file.writeFile(value);
          const next = Math.floor(received * 100 / asset.size);
          if (percent !== next) {
            percent = next;
            this.set({ stage: 'downloading', received, result });
          }
        }
      } finally { await file.close(); }
      if (received !== asset.size || 'sha256:' + hash.digest('hex') !== asset.digest?.toLowerCase()) {
        throw new Error('Installer verification failed. The download was discarded.');
      }
      const target = path.join(dir, 'Recordme-Setup-' + result.latestVersion + '.exe');
      await fs.rename(partial, target);
      controller.signal.throwIfAborted();
      this.staged = target;
      this.set({ stage: 'ready', result });
    } catch (err) {
      const cancelled = controller.signal.aborted;
      controller.abort();
      if (dir) await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      this.set({ stage: 'available', result, message: timedOut ? 'Download timed out. Try again.'
        : cancelled ? 'Download cancelled.' : errorText(err) });
    } finally {
      clearTimeout(timer);
      this.transfer = undefined;
    }
  }

  async prepareInstall(blocker: () => string | undefined): Promise<string | undefined> {
    const { stage, result } = this.state;
    const target = this.staged;
    if (stage !== 'ready' || !target || !this.asset || !result) return;
    const blocked = blocker();
    if (blocked) { this.set({ stage, result, message: blocked }); return; }
    this.set({ stage: 'verifying', result });
    try {
      const stat = await fs.lstat(target);
      if (!stat.isFile() || stat.size !== this.asset.size) throw new Error();
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(target)) hash.update(chunk);
      if ('sha256:' + hash.digest('hex') !== this.asset.digest?.toLowerCase()) throw new Error();
    } catch {
      this.staged = undefined;
      await fs.unlink(target).catch(() => {});
      this.set({ stage: 'available', result, message: 'Installer missing or changed. Download it again.' });
      return;
    }
    const reason = blocker();
    if (reason) { this.defer(reason); return; }
    return target;
  }

  defer(message: string) {
    if (this.state.stage === 'verifying') this.set({ stage: 'ready', result: this.state.result, message });
  }
}

// Remove only files this updater stages, on the next launch.
export function cleanUpdateCache() {
  const base = cachePath();
  for (const dir of readdirSync(base, { withFileTypes: true })) {
    if (!dir.isDirectory() || !/^setup-[a-zA-Z0-9]{6}$/.test(dir.name)) continue;
    const folder = path.join(base, dir.name);
    for (const name of readdirSync(folder)) {
      if (/^(installer\.part|Recordme-Setup-\d+\.\d+\.\d+\.exe)$/.test(name)) {
        unlinkSync(path.join(folder, name));
      }
    }
    rmdirSync(folder);
  }
}
