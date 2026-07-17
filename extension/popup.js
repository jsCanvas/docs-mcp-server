const DEFAULT_SERVER_URL = 'http://127.0.0.1:3847';

const serverStatusEl = document.getElementById('server-status');
const selectionStatusEl = document.getElementById('selection-status');
const captureBtn = document.getElementById('capture-btn');
const serverUrlInput = document.getElementById('server-url');
const saveSettingsBtn = document.getElementById('save-settings');
const refreshBtn = document.getElementById('refresh-btn');
const docListEl = document.getElementById('doc-list');
const emptyStateEl = document.getElementById('empty-state');
const messageEl = document.getElementById('message');

function showMessage(text, type) {
  messageEl.textContent = text;
  messageEl.className = `message ${type}`;
}

async function loadSettings() {
  const { serverUrl } = await chrome.storage.sync.get({ serverUrl: DEFAULT_SERVER_URL });
  serverUrlInput.value = serverUrl;
}

async function saveSettings() {
  const serverUrl = serverUrlInput.value.trim() || DEFAULT_SERVER_URL;
  await chrome.storage.sync.set({ serverUrl });
  showMessage('设置已保存', 'success');
  await refreshStatus();
  await loadDocuments();
}

async function refreshSelectionStatus() {
  const response = await chrome.runtime.sendMessage({ type: 'GET_SELECTION_STATUS' });
  const status = response?.status;
  if (!status) {
    selectionStatusEl.textContent = '请先在页面选中内容';
    selectionStatusEl.className = 'selection-hint empty';
    return;
  }

  if (status.hasLive || status.hasCached) {
    const preview = status.preview ? `：${status.preview}` : '';
    selectionStatusEl.textContent = status.hasLive
      ? `当前选区可用${preview}`
      : `已缓存选区（弹窗打开前选中）${preview}`;
    selectionStatusEl.className = 'selection-hint ready';
  } else {
    selectionStatusEl.textContent = '请先在页面选中内容，再打开此弹窗捕获';
    selectionStatusEl.className = 'selection-hint empty';
  }
}

async function getServerUrl() {
  const { serverUrl } = await chrome.storage.sync.get({ serverUrl: DEFAULT_SERVER_URL });
  return serverUrl.replace(/\/$/, '');
}

function buildCopyText(doc, serverUrl) {
  if (doc?.agentReference) return doc.agentReference;
  const base = serverUrl.replace(/\/$/, '');
  const id = doc.id ?? doc;
  const previewUrl = `${base}/api/snapshots/${id}.html`;
  const localLines = doc?.localPaths
    ? formatLocalPathsFromApi(doc.localPaths)
    : [`- HTML: (需 MCP 服务在线以获取本地路径)`];

  return [
    `docs-mcp-server content id: ${id}`,
    '',
    '请优先用 Read 直接读取本地文件（路径由 MCP 配置 env.DOCS_MCP_DATA_DIR 决定；必须阅读快照的 assets 目录里资源）：',
    ...localLines,
    '',
    '或通过 MCP 读取完整 HTML：',
    `- Resource: docs://snapshot/${id}`,
    `- Tool: get_snapshot_html({ "id": "${id}" })`,
    '',
    `浏览器预览: ${previewUrl}`,
  ].join('\n');
}

function formatLocalPathsFromApi(paths, maxAssetFiles = 10) {
  const lines = [
    `- 数据目录: ${paths.dataDir}`,
    `- HTML: ${paths.htmlPath ?? '(未找到)'}`,
  ];
  if (paths.assetsDir) {
    lines.push(`- 图片目录: ${paths.assetsDir}`);
    if (paths.assetFiles?.length) {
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

async function refreshStatus() {
  const response = await chrome.runtime.sendMessage({ type: 'CHECK_SERVER' });
  const online = Boolean(response?.ok);
  serverStatusEl.textContent = online ? 'MCP 服务在线' : 'MCP 服务离线';
  serverStatusEl.className = `status-badge ${online ? 'online' : 'offline'}`;
  captureBtn.disabled = !online;
  await refreshSelectionStatus();
}

function renderDocuments(documents, serverUrl) {
  docListEl.innerHTML = '';
  emptyStateEl.classList.toggle('hidden', documents.length > 0);

  for (const doc of documents) {
    const li = document.createElement('li');
    li.className = 'doc-item';

    const title = document.createElement('div');
    title.className = 'doc-title';
    title.textContent = doc.title;

    const meta = document.createElement('div');
    meta.className = 'doc-meta';
    meta.textContent = `${doc.sourceTitle} · ${new Date(doc.createdAt).toLocaleString()}`;

    const actions = document.createElement('div');
    actions.className = 'doc-actions';

    const copyBtn = document.createElement('button');
    copyBtn.textContent = '复制 ID';
    copyBtn.addEventListener('click', async () => {
      const text = buildCopyText(doc, await getServerUrl());
      await navigator.clipboard.writeText(text);
      showMessage('已复制 MCP 引用', 'success');
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.textContent = '删除';
    deleteBtn.addEventListener('click', async () => {
      const response = await chrome.runtime.sendMessage({
        type: 'DELETE_DOCUMENT',
        id: doc.id,
      });
      if (response?.ok) {
        showMessage('已删除', 'success');
        await loadDocuments();
      } else {
        showMessage(response?.error ?? '删除失败', 'error');
      }
    });

    actions.append(copyBtn, deleteBtn);
    li.append(title, meta, actions);
    docListEl.appendChild(li);
  }
}

async function loadDocuments() {
  const serverUrl = await getServerUrl();
  const response = await chrome.runtime.sendMessage({ type: 'LIST_DOCUMENTS' });
  if (!response?.ok) {
    renderDocuments([], serverUrl);
    return;
  }
  renderDocuments(response.documents ?? [], serverUrl);
}

captureBtn.addEventListener('click', async () => {
  showMessage('正在捕获...', 'success');
  const response = await chrome.runtime.sendMessage({ type: 'CAPTURE_SELECTION' });
  if (response?.ok) {
    showMessage(`捕获成功: ${response.document.title}`, 'success');
    await loadDocuments();
  } else {
    showMessage(response?.error ?? '捕获失败', 'error');
  }
});

saveSettingsBtn.addEventListener('click', saveSettings);
refreshBtn.addEventListener('click', loadDocuments);

loadSettings().then(async () => {
  await refreshStatus();
  await loadDocuments();
});
