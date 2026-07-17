import express from 'express';
import cors from 'cors';
import { z } from 'zod';
import {
  createDocument,
  deleteDocument,
  getDocument,
  getSnapshotFilePath,
  getSnapshotHtml,
  getStorageInfo,
  listDocuments,
  searchDocuments,
} from './storage.js';

const PORT = Number(process.env.DOCS_MCP_PORT ?? 3847);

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
  const documents = listDocuments().map((doc) => ({
    ...doc,
    snapshotUrl: doc.snapshotPath ? `/api/snapshots/${doc.id}.html` : undefined,
  }));
  res.json({ documents });
});

app.get('/api/documents/:id', (req, res) => {
  const doc = getDocument(req.params.id);
  if (!doc) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  res.json({
    document: {
      ...doc,
      snapshotUrl: doc.snapshotPath ? `/api/snapshots/${doc.id}.html` : undefined,
    },
  });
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

app.post('/api/documents', (req, res) => {
  const parsed = createDocumentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payload', details: parsed.error.flatten() });
    return;
  }

  const doc = createDocument(parsed.data);
  res.status(201).json({
    document: {
      ...doc,
      snapshotUrl: doc.snapshotPath ? `/api/snapshots/${doc.id}.html` : undefined,
    },
  });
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
  res.json({ documents: searchDocuments(q) });
});

app.listen(PORT, '127.0.0.1', () => {
  console.error(`[docs-mcp-server] HTTP API listening on http://127.0.0.1:${PORT}`);
});
