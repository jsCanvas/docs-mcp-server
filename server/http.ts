import express from 'express';
import cors from 'cors';
import { z } from 'zod';
import {
  createDocument,
  deleteDocument,
  formatAgentReference,
  getDocument,
  getSnapshotFilePath,
  getSnapshotHtml,
  getSnapshotLocalPaths,
  getSnapshotsDir,
  getStorageInfo,
  listDocuments,
  searchDocuments,
} from './storage.js';
import { resolveAssetPath } from './snapshot-assets.js';

const PORT = Number(process.env.DOCS_MCP_PORT ?? 3847);
const API_PUBLIC_BASE =
  process.env.DOCS_MCP_PUBLIC_URL ?? `http://127.0.0.1:${PORT}`;

function withSnapshotLinks(doc: { id: string; snapshotPath?: string }) {
  const snapshotUrl = doc.snapshotPath
    ? `${API_PUBLIC_BASE.replace(/\/$/, '')}/api/snapshots/${doc.id}.html`
    : undefined;
  return {
    ...doc,
    snapshotUrl,
    mcpResource: `docs://snapshot/${doc.id}`,
    localPaths: getSnapshotLocalPaths(doc.id),
    agentReference: formatAgentReference(doc.id, API_PUBLIC_BASE),
  };
}

const createDocumentSchema = z
  .object({
    title: z.string().optional(),
    sourceUrl: z.string().url().or(z.string().min(1)),
    sourceTitle: z.string().min(1),
    selectedText: z.string().default(''),
    captureMode: z.literal('html-snapshot').optional(),
    snapshotHtml: z.string().optional(),
    html: z.string().optional(),
    tags: z.array(z.string()).optional(),
  })
  .refine(
    (data) =>
      Boolean(data.snapshotHtml?.trim()) ||
      data.selectedText.trim().length > 0 ||
      Boolean(data.html?.trim()),
    { message: 'snapshotHtml or selectedText is required' }
  );

const app = express();

app.use(cors({ origin: true }));
app.use(express.json({ limit: '100mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'docs-mcp-server', port: PORT, captureMode: 'html-snapshot', ...getStorageInfo() });
});

app.get('/api/documents', (_req, res) => {
  const documents = listDocuments().map((doc) => withSnapshotLinks(doc));
  res.json({ documents });
});

app.get('/api/documents/:id', (req, res) => {
  const doc = getDocument(req.params.id);
  if (!doc) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  res.json({ document: withSnapshotLinks(doc) });
});

app.get('/api/snapshots/:id.html', (req, res) => {
  const id = req.params.id.replace(/\.html$/, '');
  const filePath = getSnapshotFilePath(id);
  const html = getSnapshotHtml(id);

  if (!filePath || !html) {
    res.status(404).json({ error: 'Snapshot not found' });
    return;
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
});

app.get('/api/snapshots/:id/assets/:filename', (req, res) => {
  const { id, filename } = req.params;
  const filePath = resolveAssetPath(getSnapshotsDir(), id, filename);
  if (!filePath) {
    res.status(404).json({ error: 'Asset not found' });
    return;
  }
  res.sendFile(filePath);
});

app.post('/api/documents', async (req, res) => {
  const parsed = createDocumentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payload', details: parsed.error.flatten() });
    return;
  }

  try {
    const doc = await createDocument(parsed.data);
    res.status(201).json({ document: withSnapshotLinks(doc) });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to save snapshot',
    });
  }
});

app.delete('/api/documents/:id', (req, res) => {
  const removed = deleteDocument(req.params.id);
  if (!removed) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  res.json({ ok: true });
});

app.get('/api/search', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  res.json({ documents: searchDocuments(q).map((doc) => withSnapshotLinks(doc)) });
});

app.listen(PORT, '127.0.0.1', () => {
  console.error(`[docs-mcp-server] HTTP API listening on http://127.0.0.1:${PORT}`);
});
