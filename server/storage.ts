import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  unlinkSync,
  statSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { v4 as uuidv4 } from 'uuid';
import type { CapturedDocument, CreateDocumentInput } from './types.js';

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

function saveSnapshot(id: string, html: string): { snapshotPath: string; snapshotSize: number } {
  ensureDataDirs();
  const snapshotPath = join(SNAPSHOTS_DIR, `${id}.html`);
  writeFileSync(snapshotPath, html, 'utf-8');
  return { snapshotPath, snapshotSize: statSync(snapshotPath).size };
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
  const filePath = join(SNAPSHOTS_DIR, `${id}.html`);
  if (!existsSync(filePath)) return undefined;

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
  const filePath = join(SNAPSHOTS_DIR, `${id}.html`);
  if (!existsSync(filePath)) return undefined;
  return readFileSync(filePath, 'utf-8');
}

export function getSnapshotFilePath(id: string): string | undefined {
  const filePath = join(SNAPSHOTS_DIR, `${id}.html`);
  return existsSync(filePath) ? filePath : undefined;
}

export function createDocument(input: CreateDocumentInput): CapturedDocument {
  ensureDataDirs();
  const now = new Date().toISOString();
  const id = uuidv4();

  let snapshotPath: string | undefined;
  let snapshotSize: number | undefined;

  if (input.snapshotHtml) {
    const saved = saveSnapshot(id, input.snapshotHtml);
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
    html: input.html,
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
  if (next.length === documents.length && !existsSync(join(SNAPSHOTS_DIR, `${id}.html`))) {
    return false;
  }

  writeAll(next);

  const snapshotFile = target?.snapshotPath ?? join(SNAPSHOTS_DIR, `${id}.html`);
  if (existsSync(snapshotFile)) {
    try {
      unlinkSync(snapshotFile);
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
    '## How to read full HTML content',
    `Use MCP tool \`get_snapshot_html\` with id="${doc.id}",`,
    `or read MCP Resource \`docs://snapshot/${doc.id}\`.`,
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
