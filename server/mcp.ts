import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  formatDocumentForAgent,
  formatSnapshotLocalPaths,
  getDocument,
  getSnapshotHtml,
  getSnapshotLocalPaths,
  getStorageInfo,
  listDocuments,
  searchDocuments,
} from './storage.js';

const server = new McpServer({
  name: 'docs-mcp-server',
  version: '2.0.0',
});

server.registerResource(
  'documents-index',
  'docs://index',
  {
    title: 'Captured Documents Index',
    description: 'Overview of HTML snapshots captured from web page selections',
    mimeType: 'text/markdown',
  },
  async () => {
    const docs = listDocuments();
    const lines = ['# Captured Documents Index', '', `Total: ${docs.length}`, ''];

    for (const doc of docs) {
      const paths = getSnapshotLocalPaths(doc.id);
      lines.push(
        `- **${doc.title}**`,
        `  - ID: \`${doc.id}\``,
        `  - Mode: ${doc.captureMode}`,
        `  - Source: ${doc.sourceTitle}`,
        `  - URL: ${doc.sourceUrl}`,
        `  - Snapshot: docs://snapshot/${doc.id}`,
        `  - HTML file: ${paths.htmlPath ?? '(missing)'}`,
        `  - Assets dir: ${paths.assetsDir ?? '(none)'}`,
        `  - Captured: ${doc.createdAt}`,
        ''
      );
    }

    return {
      contents: [{ uri: 'docs://index', mimeType: 'text/markdown', text: lines.join('\n') }],
    };
  }
);

server.registerResource(
  'document-meta',
  new ResourceTemplate('docs://document/{id}', { list: undefined }),
  {
    title: 'Captured Document Metadata',
    description: 'Metadata and text preview for a captured HTML snapshot',
    mimeType: 'text/markdown',
  },
  async (uri, { id }) => {
    const doc = getDocument(String(id));
    if (!doc) throw new Error(`Document not found: ${id}`);

    return {
      contents: [
        { uri: uri.href, mimeType: 'text/markdown', text: formatDocumentForAgent(doc) },
      ],
    };
  }
);

server.registerResource(
  'snapshot-html',
  new ResourceTemplate('docs://snapshot/{id}', { list: undefined }),
  {
    title: 'HTML Snapshot',
    description:
      'Self-contained HTML file of the captured selection with inline styles, images, and diagrams',
    mimeType: 'text/html',
  },
  async (uri, { id }) => {
    const html = getSnapshotHtml(String(id));
    if (!html) throw new Error(`Snapshot not found: ${id}`);

    return {
      contents: [{ uri: uri.href, mimeType: 'text/html', text: html }],
    };
  }
);

server.registerResource(
  'snapshot-local-paths',
  new ResourceTemplate('docs://snapshot/{id}/paths', { list: undefined }),
  {
    title: 'Snapshot Local File Paths',
    description:
      'Absolute filesystem paths for HTML and image assets. Agents can read these files directly with the Read tool.',
    mimeType: 'text/markdown',
  },
  async (uri, { id }) => {
    const snapshotId = String(id);
    const doc = getDocument(snapshotId);
    if (!doc && !getSnapshotHtml(snapshotId)) {
      throw new Error(`Snapshot not found: ${snapshotId}`);
    }

    const lines = [
      `# Local paths for snapshot ${snapshotId}`,
      '',
      'Use the Read tool on these paths (configured via MCP env `DOCS_MCP_DATA_DIR`).',
      '',
      ...formatSnapshotLocalPaths(snapshotId),
    ];

    return {
      contents: [{ uri: uri.href, mimeType: 'text/markdown', text: lines.join('\n') }],
    };
  }
);

server.registerTool(
  'list_documents',
  {
    title: 'List captured documents',
    description: 'List all HTML snapshots captured from web page selections.',
    inputSchema: {},
  },
  async () => ({
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          listDocuments().map((doc) => ({
            id: doc.id,
            title: doc.title,
            captureMode: doc.captureMode,
            sourceTitle: doc.sourceTitle,
            sourceUrl: doc.sourceUrl,
            snapshotResource: `docs://snapshot/${doc.id}`,
            localPaths: getSnapshotLocalPaths(doc.id),
            preview: doc.selectedText.slice(0, 200),
            snapshotSize: doc.snapshotSize,
            createdAt: doc.createdAt,
          })),
          null,
          2
        ),
      },
    ],
  })
);

server.registerTool(
  'get_document',
  {
    title: 'Get captured document metadata',
    description: 'Get metadata and text preview. Use get_snapshot_html for full rendered HTML.',
    inputSchema: { id: z.string().describe('Document ID') },
  },
  async ({ id }) => {
    const doc = getDocument(id);
    if (!doc) {
      return { content: [{ type: 'text', text: `Document not found: ${id}` }], isError: true };
    }
    return { content: [{ type: 'text', text: formatDocumentForAgent(doc) }] };
  }
);

server.registerTool(
  'get_snapshot_html',
  {
    title: 'Get HTML snapshot',
    description:
      'Retrieve the full self-contained HTML snapshot of a captured selection. Prefer this over get_document when you need the actual page content with styles and images.',
    inputSchema: { id: z.string().describe('Document ID from list_documents') },
  },
  async ({ id }) => {
    const html = getSnapshotHtml(id);
    if (!html) {
      const info = getStorageInfo();
      return {
        content: [
          {
            type: 'text',
            text: `Snapshot not found: ${id}\nMCP data dir: ${info.dataDir}\nDocuments indexed: ${info.documentCount}`,
          },
        ],
        isError: true,
      };
    }
    return { content: [{ type: 'text', text: html }] };
  }
);

server.registerTool(
  'get_snapshot_paths',
  {
    title: 'Get snapshot local file paths',
    description:
      'Return absolute filesystem paths for HTML and image assets. Prefer Read on these paths over HTTP when the data dir is accessible.',
    inputSchema: { id: z.string().describe('Document ID') },
  },
  async ({ id }) => {
    const paths = getSnapshotLocalPaths(id);
    if (!paths.htmlPath) {
      return { content: [{ type: 'text', text: `Snapshot not found: ${id}` }], isError: true };
    }
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(paths, null, 2),
        },
      ],
    };
  }
);

server.registerTool(
  'search_documents',
  {
    title: 'Search captured documents',
    description: 'Search by keyword in title, preview text, source, or tags.',
    inputSchema: { query: z.string().describe('Search keyword') },
  },
  async ({ query }) => ({
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          searchDocuments(query).map((doc) => ({
            id: doc.id,
            title: doc.title,
            sourceTitle: doc.sourceTitle,
            sourceUrl: doc.sourceUrl,
            snapshotResource: `docs://snapshot/${doc.id}`,
            localPaths: getSnapshotLocalPaths(doc.id),
            preview: doc.selectedText.slice(0, 200),
            createdAt: doc.createdAt,
          })),
          null,
          2
        ),
      },
    ],
  })
);

async function main(): Promise<void> {
  const info = getStorageInfo();
  console.error('[docs-mcp-server] MCP stdio server running (html-snapshot mode)');
  console.error(`[docs-mcp-server] data dir: ${info.dataDir} (${info.documentCount} documents)`);

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  console.error('[docs-mcp-server] Fatal error:', error);
  process.exit(1);
});
