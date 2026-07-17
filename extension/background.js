const DEFAULT_SERVER_URL = 'http://127.0.0.1:3847';

async function getServerUrl() {
  const { serverUrl } = await chrome.storage.sync.get({ serverUrl: DEFAULT_SERVER_URL });
  return serverUrl.replace(/\/$/, '');
}

async function checkServerHealth() {
  try {
    const response = await fetch(`${await getServerUrl()}/api/health`);
    return response.ok;
  } catch {
    return false;
  }
}

async function ensureContentScript(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'GET_SELECTION_STATUS' });
    return;
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['snapshot.js', 'content.js'],
    });
  }
}

async function captureFromActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    throw new Error('未找到当前标签页');
  }

  if (tab.url?.startsWith('chrome://') || tab.url?.startsWith('chrome-extension://')) {
    throw new Error('无法在浏览器内部页面捕获内容');
  }

  await ensureContentScript(tab.id);

  const response = await chrome.tabs.sendMessage(tab.id, { type: 'GET_CAPTURE' });
  if (!response?.ok || !response.data) {
    throw new Error(response?.error ?? '无法捕获选区，请先在页面选中内容');
  }

  return {
    ...response.data,
    sourceUrl: tab.url ?? response.data.sourceUrl,
    sourceTitle: tab.title ?? response.data.sourceTitle,
  };
}

async function sendToServer(payload) {
  const response = await fetch(`${await getServerUrl()}/api/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Server error (${response.status}): ${errorBody}`);
  }

  return response.json();
}

async function captureAndSend() {
  const payload = await captureFromActiveTab();
  const result = await sendToServer(payload);
  return result.document;
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'capture-to-mcp',
    title: 'Capture selection to MCP',
    contexts: ['selection'],
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'capture-to-mcp') {
    return;
  }

  try {
    const doc = await captureAndSend();
    if (tab?.id) {
      chrome.tabs.sendMessage(tab.id, {
        type: 'CAPTURE_SUCCESS',
        document: doc,
      }).catch(() => {});
    }
  } catch (error) {
    console.error('[docs-mcp]', error);
    if (tab?.id) {
      chrome.tabs.sendMessage(tab.id, {
        type: 'CAPTURE_ERROR',
        message: error instanceof Error ? error.message : String(error),
      }).catch(() => {});
    }
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'CAPTURE_SELECTION') {
    captureAndSend()
      .then((doc) => sendResponse({ ok: true, document: doc }))
      .catch((error) =>
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        })
      );
    return true;
  }

  if (message.type === 'CHECK_SERVER') {
    checkServerHealth()
      .then((ok) => sendResponse({ ok }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === 'GET_SELECTION_STATUS') {
    (async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab?.id) {
          sendResponse({ ok: false, status: { hasLive: false, hasCached: false, preview: '' } });
          return;
        }
        await ensureContentScript(tab.id);
        const response = await chrome.tabs.sendMessage(tab.id, { type: 'GET_SELECTION_STATUS' });
        sendResponse(response);
      } catch {
        sendResponse({ ok: false, status: { hasLive: false, hasCached: false, preview: '' } });
      }
    })();
    return true;
  }

  if (message.type === 'LIST_DOCUMENTS') {
    getServerUrl()
      .then((url) => fetch(`${url}/api/documents`))
      .then((res) => res.json())
      .then((data) => sendResponse({ ok: true, ...data }))
      .catch((error) =>
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        })
      );
    return true;
  }

  if (message.type === 'DELETE_DOCUMENT') {
    getServerUrl()
      .then((url) => fetch(`${url}/api/documents/${message.id}`, { method: 'DELETE' }))
      .then((res) => sendResponse({ ok: res.ok }))
      .catch((error) =>
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        })
      );
    return true;
  }

  return false;
});
