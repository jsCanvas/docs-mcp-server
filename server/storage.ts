import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  unlinkSync,
  statSync,
  rmSync,
  readdirSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { v4 as uuidv4 } from 'uuid';
import type { CapturedDocument, CreateDocumentInput } from './types.js';
import {
  externalizeSnapshotImages,
  getLegacySnapshotPath,
  getSnapshotAssetsDir,
  resolveSnapshotHtmlPath,
  stripDataUrlsForMetadata,
} from './snapshot-assets.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

function resolveProjectRoot(): string {
  // dist/server/*.js → project root is two levels up
  if (__dirname.endsWith('/dist/server') || __dirname.includes('/dist/server/')) {
    return join(__dirname, '..', '..');
  }
  // server/*.ts (tsx dev) → one level up
  return join(__dirname, '..');
}

const PROJECT_ROOT = resolveProjectRoot();
const DATA_DIR = process.env.DOCS_MCP_DATA_DIR ?? join(PROJECT_ROOT, 'data');
const SNAPSHOTS_DIR = join(DATA_DIR, 'snapshots');
const DATA_FILE = join(DATA_DIR, 'documents.json');
const API_BASE_URL =
  process.env.DOCS_MCP_PUBLIC_URL ??
  `http://127.0.0.1:${process.env.DOCS_MCP_PORT ?? '3847'}`;

function ensureDataDirs(): void {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  if (!existsSync(SNAPSHOTS_DIR)) mkdirSync(SNAPSHOTS_DIR, { recursive: true });
  if (!existsSync(DATA_FILE)) writeFileSync(DATA_FILE, '[]', 'utf-8');
}

function readAll(): CapturedDocument[] {
  ensureDataDirs();
  try {
    return JSON.parse(readFileSync(DATA_FILE, 'utf-8')) as CapturedDocument[];
  } catch {
    return [];
  }
}

function writeAll(documents: CapturedDocument[]): void {
  ensureDataDirs();
  writeFileSync(DATA_FILE, JSON.stringify(documents, null, 2), 'utf-8');
}

function deriveTitle(input: CreateDocumentInput): string {
  if (input.title?.trim()) return input.title.trim();
  const firstLine = input.selectedText.split('\n').find((line) => line.trim()) ?? '';
  const trimmed = firstLine.trim().slice(0, 80);
  return (
    trimmed ||
    input.sourceTitle.replace(/[\u200B-\u200D\uFEFF\u2060\u00AD\u034F\u061C\u180E\uFFA8\uFFF9-\uFFFB]/g, '').trim() ||
    'Untitled snapshot'
  );
}

async function saveSnapshot(
  id: string,
  html: string
): Promise<{ snapshotPath: string; snapshotSize: number; assetCount: number }> {
  ensureDataDirs();
  const saved = await externalizeSnapshotImages(id, html, SNAPSHOTS_DIR, API_BASE_URL);
  return {
    snapshotPath: saved.snapshotPath,
    snapshotSize: saved.snapshotSize,
    assetCount: saved.assetCount,
  };
}

export function getDataDir(): string {
  ensureDataDirs();
  return DATA_DIR;
}

export function getSnapshotsDir(): string {
  ensureDataDirs();
  return SNAPSHOTS_DIR;
}

export function listDocuments(): CapturedDocument[] {
  return readAll().sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

export function getDocument(id: string): CapturedDocument | undefined {
  const doc = readAll().find((d) => d.id === id);
  if (doc) return doc;

  // Fallback: snapshot file exists but metadata missing (e.g. after path migration)
  const filePath = resolveSnapshotHtmlPath(SNAPSHOTS_DIR, id);
  if (!filePath) return undefined;

  const stat = statSync(filePath);
  return {
    id,
    title: `Snapshot ${id.slice(0, 8)}`,
    sourceUrl: '',
    sourceTitle: 'Unknown',
    selectedText: '',
    captureMode: 'html-snapshot',
    snapshotPath: filePath,
    snapshotSize: stat.size,
    tags: [],
    createdAt: stat.birthtime.toISOString(),
    updatedAt: stat.mtime.toISOString(),
  };
}

export function getSnapshotHtml(id: string): string | undefined {
  const filePath = resolveSnapshotHtmlPath(SNAPSHOTS_DIR, id);
  if (!filePath) return undefined;
  return readFileSync(filePath, 'utf-8');
}

export function getSnapshotFilePath(id: string): string | undefined {
  return resolveSnapshotHtmlPath(SNAPSHOTS_DIR, id);
}

export interface SnapshotLocalPaths {
  dataDir: string;
  snapshotsDir: string;
  htmlPath?: string;
  assetsDir?: string;
  assetFiles: string[];
}

export function getSnapshotLocalPaths(id: string): SnapshotLocalPaths {
  const htmlPath = resolveSnapshotHtmlPath(SNAPSHOTS_DIR, id);
  const assetsDirPath = getSnapshotAssetsDir(SNAPSHOTS_DIR, id);
  const assetsDir = existsSync(assetsDirPath) ? assetsDirPath : undefined;
  const assetFiles =
    assetsDir && existsSync(assetsDir)
      ? readdirSync(assetsDir)
          .filter((name) => !name.startsWith('.'))
          .sort()
          .map((name) => join(assetsDir, name))
      : [];

  return {
    dataDir: DATA_DIR,
    snapshotsDir: SNAPSHOTS_DIR,
    htmlPath,
    assetsDir,
    assetFiles,
  };
}

export function formatSnapshotLocalPaths(id: string, maxAssetFiles = 10): string[] {
  const paths = getSnapshotLocalPaths(id);
  const lines = [
    `- 数据目录: ${paths.dataDir}`,
    `- HTML: ${paths.htmlPath ?? '(未找到)'}`,
  ];

  if (paths.assetsDir) {
    lines.push(`- 图片目录: ${paths.assetsDir}`);
    if (paths.assetFiles.length > 0) {
      lines.push(`- 图片文件 (${paths.assetFiles.length}):`);
      const listed = paths.assetFiles.slice(0, maxAssetFiles);
      for (const file of listed) {
        lines.push(`  - ${file}`);
      }
      if (paths.assetFiles.length > maxAssetFiles) {
        lines.push(`  - ... 另有 ${paths.assetFiles.length - maxAssetFiles} 个文件，请 Read 图片目录`);
      }
    }
  }

  return lines;
}

export function formatAgentReference(id: string, apiBase: string = API_BASE_URL): string {
  const base = apiBase.replace(/\/$/, '');
  const previewUrl = `${base}/api/snapshots/${id}.html`;
  return [
    `docs-mcp-server content id: ${id}`,
    '',
    '请优先用 Read 直接读取本地文件（路径由 MCP 配置 env.DOCS_MCP_DATA_DIR 决定；必须阅读快照的 assets 目录里资源）：',
    ...formatSnapshotLocalPaths(id),
    '',
    '或通过 MCP 读取完整 HTML：',
    `- Resource: docs://snapshot/${id}`,
    `- Tool: get_snapshot_html({ "id": "${id}" })`,
    '',
    `浏览器预览: ${previewUrl}`,
  ].join('\n');
}

export async function createDocument(input: CreateDocumentInput): Promise<CapturedDocument> {
  ensureDataDirs();
  const now = new Date().toISOString();
  const id = uuidv4();

  let snapshotPath: string | undefined;
  let snapshotSize: number | undefined;

  if (input.snapshotHtml) {
    const saved = await saveSnapshot(id, input.snapshotHtml);
    snapshotPath = saved.snapshotPath;
    snapshotSize = saved.snapshotSize;
  }

  const doc: CapturedDocument = {
    id,
    title: deriveTitle(input),
    sourceUrl: input.sourceUrl,
    sourceTitle: input.sourceTitle,
    selectedText: input.selectedText,
    captureMode: input.captureMode ?? 'html-snapshot',
    snapshotPath,
    snapshotSize,
    html: input.html ? stripDataUrlsForMetadata(input.html) : undefined,
    tags: input.tags ?? [],
    createdAt: now,
    updatedAt: now,
  };

  const documents = readAll();
  documents.push(doc);
  writeAll(documents);
  return doc;
}

export function deleteDocument(id: string): boolean {
  const documents = readAll();
  const target = documents.find((doc) => doc.id === id);
  const next = documents.filter((doc) => doc.id !== id);
  const hasSnapshot =
    resolveSnapshotHtmlPath(SNAPSHOTS_DIR, id) ?? existsSync(getLegacySnapshotPath(SNAPSHOTS_DIR, id));
  if (next.length === documents.length && !hasSnapshot) {
    return false;
  }

  writeAll(next);

  const snapshotDir = join(SNAPSHOTS_DIR, id);
  if (existsSync(snapshotDir)) {
    try {
      rmSync(snapshotDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }

  const legacyFile = target?.snapshotPath ?? getLegacySnapshotPath(SNAPSHOTS_DIR, id);
  if (existsSync(legacyFile)) {
    try {
      unlinkSync(legacyFile);
    } catch {
      /* ignore */
    }
  }
  return true;
}

export function searchDocuments(query: string): CapturedDocument[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return listDocuments();

  return listDocuments().filter((doc) => {
    const haystack = [doc.title, doc.sourceTitle, doc.sourceUrl, doc.selectedText, doc.tags.join(' ')]
      .join('\n')
      .toLowerCase();
    return haystack.includes(normalized);
  });
}

export function formatDocumentForAgent(doc: CapturedDocument): string {
  const ref = formatAgentReference(doc.id);
  const lines = [
    `# ${doc.title}`,
    '',
    '## Metadata',
    `- **ID**: ${doc.id}`,
    `- **Capture mode**: ${doc.captureMode}`,
    `- **Source**: ${doc.sourceTitle}`,
    `- **URL**: ${doc.sourceUrl}`,
    `- **Captured at**: ${doc.createdAt}`,
    `- **Data dir**: ${DATA_DIR}`,
  ];

  if (doc.snapshotSize) {
    lines.push(`- **Snapshot size**: ${(doc.snapshotSize / 1024).toFixed(1)} KB`);
  }

  if (doc.tags.length > 0) {
    lines.push(`- **Tags**: ${doc.tags.join(', ')}`);
  }

  lines.push(
    '',
    '## Local files (Read tool)',
    ...formatSnapshotLocalPaths(doc.id).map((line) => line.replace(/^- /, '- **').replace(/: /, '**: ')),
    '',
    '## Agent reference (copy to chat)',
    '```',
    ref,
    '```',
    '',
    '## Text preview',
    doc.selectedText.slice(0, 2000) || '(empty — use get_snapshot_html for full content)',
  );

  return lines.join('\n');
}

export function getStorageInfo() {
  ensureDataDirs();
  return {
    projectRoot: PROJECT_ROOT,
    dataDir: DATA_DIR,
    snapshotsDir: SNAPSHOTS_DIR,
    documentCount: readAll().length,
  };
}
