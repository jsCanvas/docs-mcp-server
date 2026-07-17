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

function buildCopyText(id, serverUrl) {
  const base = serverUrl.replace(/\/$/, '');
  return `docs-mcp-server content id: ${id}\n@${base}/api/snapshots/${id}.html `;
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
      const baseUrl = serverUrl || (await getServerUrl());
      const text = buildCopyText(doc.id, baseUrl);
      await navigator.clipboard.writeText(text);
      showMessage('已复制 ID 与 HTML 路径', 'success');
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
