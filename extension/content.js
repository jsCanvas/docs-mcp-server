(function () {
  function showToast(message, type) {
    const existing = document.getElementById('docs-mcp-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.id = 'docs-mcp-toast';
    toast.textContent = message;
    toast.style.cssText = [
      'position: fixed',
      'top: 20px',
      'right: 20px',
      'z-index: 2147483647',
      'padding: 12px 16px',
      'border-radius: 8px',
      'font: 14px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      'color: #fff',
      'background: ' + (type === 'error' ? '#dc2626' : '#059669'),
      'box-shadow: 0 8px 24px rgba(0,0,0,0.18)',
      'max-width: 360px',
    ].join(';');

    document.documentElement.appendChild(toast);
    setTimeout(() => toast.remove(), 3200);
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === 'GET_CAPTURE') {
      (async () => {
        try {
          const capture = window.__docsMcpCaptureSelection;
          const result = typeof capture === 'function' ? await capture() : null;
          if (result) {
            sendResponse({ ok: true, data: result });
          } else {
            const status =
              typeof window.__docsMcpGetSelectionStatus === 'function'
                ? window.__docsMcpGetSelectionStatus()
                : null;
            sendResponse({
              ok: false,
              error: status?.hasCached
                ? '选区已失效，请重新选中内容后再捕获'
                : '请先在页面选中内容，再点击捕获',
              status,
            });
          }
        } catch (error) {
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      })();
      return true;
    }

    if (message.type === 'GET_SELECTION_STATUS') {
      const status =
        typeof window.__docsMcpGetSelectionStatus === 'function'
          ? window.__docsMcpGetSelectionStatus()
          : { hasLive: false, hasCached: false, preview: '' };
      sendResponse({ ok: true, status });
      return true;
    }

    if (message.type === 'CAPTURE_SUCCESS') {
      showToast(`已捕获到 MCP: ${message.document?.title ?? '文档片段'}`, 'success');
    }
    if (message.type === 'CAPTURE_ERROR') {
      showToast(`捕获失败: ${message.message}`, 'error');
    }

    return false;
  });
})();
