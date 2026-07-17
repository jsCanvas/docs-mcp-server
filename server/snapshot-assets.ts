import { createHash } from 'node:crypto';
import {
  mkdirSync,
  writeFileSync,
  statSync,
  readdirSync,
  existsSync,
} from 'node:fs';
import { join } from 'node:path';

const IMG_TAG_RE = /<img\b[^>]*>/gi;
const SRC_RE = /\ssrc=(["'])(.*?)\1/i;
const DATA_IMG_RE = /^data:(image\/[^;]+);base64,(.+)$/;

const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
};

function extFromMime(mime: string): string {
  return MIME_EXT[mime.toLowerCase()] ?? 'bin';
}

function parseDataImage(dataUrl: string): { mime: string; buffer: Buffer } | null {
  const m = dataUrl.match(DATA_IMG_RE);
  if (!m) return null;
  try {
    return { mime: m[1], buffer: Buffer.from(m[2], 'base64') };
  } catch {
    return null;
  }
}

function writeAsset(assetsDir: string, buffer: Buffer, mime: string, index: number): string {
  const hash = createHash('sha256').update(buffer).digest('hex').slice(0, 8);
  const filename = `img-${String(index).padStart(3, '0')}-${hash}.${extFromMime(mime)}`;
  writeFileSync(join(assetsDir, filename), buffer);
  return filename;
}

function assetUrl(apiBase: string, snapshotId: string, filename: string): string {
  return `${apiBase.replace(/\/$/, '')}/api/snapshots/${snapshotId}/assets/${filename}`;
}

function ensureOriginalSrcAttr(tag: string, originalUrl: string): string {
  if (/data-original-src=/i.test(tag)) return tag;
  return tag.replace(/^<img/i, `<img data-original-src="${originalUrl.replace(/"/g, '&quot;')}"`);
}

function replaceImgSrc(tag: string, nextSrc: string): string {
  if (SRC_RE.test(tag)) {
    return tag.replace(SRC_RE, ` src="${nextSrc}"`);
  }
  return tag.replace(/^<img/i, `<img src="${nextSrc}"`);
}

function externalizeDataUrlsInHtml(
  html: string,
  assetsDir: string,
  snapshotId: string,
  apiBase: string
): { html: string; count: number } {
  let count = 0;
  const next = html.replace(IMG_TAG_RE, (tag) => {
    const srcMatch = tag.match(SRC_RE);
    if (!srcMatch) return tag;
    const src = srcMatch[2];
    if (!src.startsWith('data:image/')) return tag;

    const parsed = parseDataImage(src);
    if (!parsed) return tag;

    const filename = writeAsset(assetsDir, parsed.buffer, parsed.mime, count++);
    const url = assetUrl(apiBase, snapshotId, filename);
    return replaceImgSrc(tag, url);
  });
  return { html: next, count };
}

async function fetchRemoteImage(url: string): Promise<{ buffer: Buffer; mime: string } | null> {
  try {
    const res = await fetch(url, { redirect: 'follow' });
    if (!res.ok) return null;
    const ct = (res.headers.get('content-type') ?? 'image/png').split(';')[0].trim();
    if (!ct.startsWith('image/')) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length === 0) return null;
    return { buffer, mime: ct };
  } catch {
    return null;
  }
}

async function mirrorRemoteImagesInHtml(
  html: string,
  assetsDir: string,
  snapshotId: string,
  apiBase: string,
  startIndex: number
): Promise<{ html: string; count: number }> {
  let count = startIndex;
  const parts: string[] = [];
  let last = 0;

  for (const match of html.matchAll(IMG_TAG_RE)) {
    const index = match.index ?? 0;
    parts.push(html.slice(last, index));
    let tag = match[0];
    last = index + tag.length;

    const srcMatch = tag.match(SRC_RE);
    if (!srcMatch) {
      parts.push(tag);
      continue;
    }

    const src = srcMatch[2];
    if (!/^https?:\/\//i.test(src)) {
      parts.push(tag);
      continue;
    }

    const fetched = await fetchRemoteImage(src);
    if (!fetched) {
      tag = ensureOriginalSrcAttr(tag, src);
      parts.push(tag);
      continue;
    }

    const filename = writeAsset(assetsDir, fetched.buffer, fetched.mime, count++);
    const url = assetUrl(apiBase, snapshotId, filename);
    tag = replaceImgSrc(tag, url);
    tag = ensureOriginalSrcAttr(tag, src);
    parts.push(tag);
  }

  parts.push(html.slice(last));
  return { html: parts.join(''), count };
}

export interface ExternalizeResult {
  snapshotDir: string;
  snapshotPath: string;
  assetCount: number;
  snapshotSize: number;
}

export function getSnapshotIndexPath(snapshotsDir: string, id: string): string {
  return join(snapshotsDir, id, 'index.html');
}

export function getLegacySnapshotPath(snapshotsDir: string, id: string): string {
  return join(snapshotsDir, `${id}.html`);
}

export function resolveSnapshotHtmlPath(snapshotsDir: string, id: string): string | undefined {
  const folderPath = getSnapshotIndexPath(snapshotsDir, id);
  if (existsSync(folderPath)) return folderPath;
  const legacyPath = getLegacySnapshotPath(snapshotsDir, id);
  if (existsSync(legacyPath)) return legacyPath;
  return undefined;
}

export function getSnapshotAssetsDir(snapshotsDir: string, id: string): string {
  return join(snapshotsDir, id, 'assets');
}

export function resolveAssetPath(snapshotsDir: string, id: string, filename: string): string | undefined {
  if (!/^[a-zA-Z0-9._-]+$/.test(filename)) return undefined;
  const filePath = join(getSnapshotAssetsDir(snapshotsDir, id), filename);
  return existsSync(filePath) ? filePath : undefined;
}

function dirSize(dir: string): number {
  if (!existsSync(dir)) return 0;
  let total = 0;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    try {
      total += statSync(p).size;
    } catch {
      /* ignore */
    }
  }
  return total;
}

export async function externalizeSnapshotImages(
  snapshotId: string,
  html: string,
  snapshotsDir: string,
  apiBaseUrl: string
): Promise<ExternalizeResult> {
  const snapshotDir = join(snapshotsDir, snapshotId);
  const assetsDir = getSnapshotAssetsDir(snapshotsDir, snapshotId);
  mkdirSync(assetsDir, { recursive: true });

  const dataPass = externalizeDataUrlsInHtml(html, assetsDir, snapshotId, apiBaseUrl);
  const remotePass = await mirrorRemoteImagesInHtml(
    dataPass.html,
    assetsDir,
    snapshotId,
    apiBaseUrl,
    dataPass.count
  );

  const snapshotPath = getSnapshotIndexPath(snapshotsDir, snapshotId);
  writeFileSync(snapshotPath, remotePass.html, 'utf-8');

  const htmlSize = statSync(snapshotPath).size;
  const assetsSize = dirSize(assetsDir);

  return {
    snapshotDir,
    snapshotPath,
    assetCount: remotePass.count,
    snapshotSize: htmlSize + assetsSize,
  };
}

/** Strip base64 from fragment stored in documents.json metadata */
export function stripDataUrlsForMetadata(html: string): string {
  return html.replace(/src=(["'])data:image\/[^"']+\1/gi, 'src=$1[externalized-image]$1');
}
