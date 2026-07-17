(function () {
  const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF\u2060\u00AD\u034F\u061C\u180E\uFFA8\uFFF9-\uFFFB]/g;

  const INLINE_STYLE_PROPS = [
    'display', 'position', 'top', 'right', 'bottom', 'left', 'z-index',
    'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
    'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
    'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
    'border', 'border-top', 'border-right', 'border-bottom', 'border-left',
    'border-radius', 'border-collapse', 'box-shadow', 'box-sizing',
    'background', 'background-color', 'background-image', 'background-size',
    'background-position', 'background-repeat',
    'color', 'font', 'font-size', 'font-weight', 'font-family', 'font-style',
    'line-height', 'letter-spacing', 'text-align', 'text-decoration', 'text-indent',
    'text-transform', 'white-space', 'word-break', 'word-wrap', 'overflow-wrap',
    'vertical-align', 'flex', 'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink',
    'align-items', 'align-self', 'justify-content', 'gap', 'grid', 'grid-template-columns',
    'grid-template-rows', 'overflow', 'overflow-x', 'overflow-y', 'opacity', 'visibility',
    'list-style', 'list-style-type', 'list-style-position', 'table-layout',
    'border-spacing', 'object-fit', 'transform', 'filter',
  ];

  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'LINK', 'META', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED',
  ]);

  function normalizeText(text) {
    return (text || '')
      .replace(ZERO_WIDTH_RE, '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function cleanTitle(title) {
    return normalizeText(title).replace(/^[-–—\s]+|[-–—\s]+$/g, '');
  }

  function toAbsoluteUrl(url) {
    if (!url || url.startsWith('data:') || url.startsWith('blob:')) return url;
    try {
      return new URL(url, location.href).href;
    } catch {
      return url;
    }
  }

  function shouldSkipStyleProp(el, prop, value) {
    if (!value || value === 'initial' || value === 'auto' || value === 'normal') return true;
    if (prop === 'width' && value.endsWith('px') && parseFloat(value) === 0) return true;
    if (prop === 'height' && value.endsWith('px') && parseFloat(value) === 0) return true;

    // Feishu aspect-ratio box hack: padding-top % + absolutely positioned img
    if (prop === 'padding-top' && value.endsWith('%') && el.querySelector('img, canvas, svg, video')) {
      return true;
    }
    if (prop === 'padding-bottom' && value.endsWith('%') && el.querySelector('img, canvas, svg, video')) {
      return true;
    }

    // Skip huge fixed widths on layout wrappers — use max-width in post-process instead
    if (
      (prop === 'width' || prop === 'min-width') &&
      value.endsWith('px') &&
      parseFloat(value) > 900 &&
      !['IMG', 'SVG', 'CANVAS', 'VIDEO'].includes(el.tagName)
    ) {
      return true;
    }

    // Skip zero-height containers that rely on padding hack
    if (
      prop === 'height' &&
      (value === '0px' || value === '0') &&
      el.querySelector('img, canvas, svg, video')
    ) {
      return true;
    }

    return false;
  }

  function buildInlineStyle(sourceEl, targetEl) {
    const computed = getComputedStyle(sourceEl);
    const parts = [];

    for (const prop of INLINE_STYLE_PROPS) {
      const value = computed.getPropertyValue(prop);
      if (shouldSkipStyleProp(sourceEl, prop, value)) continue;
      parts.push(`${prop}:${value}`);
    }

    if (parts.length > 0) {
      targetEl.setAttribute('style', parts.join(';'));
    }
  }

  async function tryInlineImageViaCanvas(imgEl) {
    if (!imgEl.complete || !imgEl.naturalWidth) {
      await new Promise((resolve) => {
        if (imgEl.complete) resolve(undefined);
        else {
          imgEl.addEventListener('load', () => resolve(undefined), { once: true });
          imgEl.addEventListener('error', () => resolve(undefined), { once: true });
        }
      });
    }
    if (!imgEl.naturalWidth) return false;

    try {
      const canvas = document.createElement('canvas');
      canvas.width = imgEl.naturalWidth;
      canvas.height = imgEl.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;
      ctx.drawImage(imgEl, 0, 0);
      const dataUrl = canvas.toDataURL('image/png');
      if (dataUrl && dataUrl !== 'data:,') {
        imgEl.setAttribute('src', dataUrl);
        return true;
      }
    } catch {
      /* tainted canvas or blob restriction */
    }
    return false;
  }

  async function tryInlineImage(imgEl) {
    const src = imgEl.currentSrc || imgEl.src || imgEl.getAttribute('data-src') || '';
    const absolute = toAbsoluteUrl(src);

    imgEl.removeAttribute('srcset');
    imgEl.removeAttribute('data-src');

    // blob: URLs — rasterize via canvas while still on source page
    if (absolute.startsWith('blob:')) {
      const originalSrc = absolute;
      const inlined = await tryInlineImageViaCanvas(imgEl);
      if (inlined) {
        imgEl.setAttribute('data-original-src', originalSrc);
        return;
      }
      imgEl.setAttribute('src', originalSrc);
      return;
    }

    if (!absolute) return;
    imgEl.setAttribute('src', absolute);
    if (absolute.startsWith('data:')) return;

    try {
      const response = await fetch(absolute, { mode: 'cors', credentials: 'omit' });
      if (!response.ok) return;
      const blob = await response.blob();
      if (!blob.type.startsWith('image/')) return;
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      imgEl.setAttribute('src', dataUrl);
      imgEl.setAttribute('data-original-src', absolute);
    } catch {
      imgEl.setAttribute('data-original-src', absolute);
    }
  }

  function getImageDimensions(img) {
    const w = img.naturalWidth || parseInt(img.getAttribute('width'), 10) || 0;
    const h = img.naturalHeight || parseInt(img.getAttribute('height'), 10) || 0;
    return { w, h };
  }

  function buildCleanImageFigure(img) {
    const { w, h } = getImageDimensions(img);
    const figure = document.createElement('figure');
    figure.className = 'docs-mcp-captured-image';
    figure.setAttribute('style', 'margin: 12px 0; padding: 0; max-width: 100%;');

    const newImg = document.createElement('img');
    newImg.alt = img.alt || img.title || 'image';
    if (img.src) newImg.src = img.src;
    if (img.getAttribute('data-original-src')) {
      newImg.setAttribute('data-original-src', img.getAttribute('data-original-src'));
    }

    const parts = ['display: block', 'max-width: 100%', 'height: auto', 'margin: 0 auto'];
    if (w > 0 && h > 0) parts.push(`aspect-ratio: ${w} / ${h}`);
    newImg.setAttribute('style', parts.join('; '));
    if (w > 0) newImg.setAttribute('width', String(w));
    if (h > 0) newImg.setAttribute('height', String(h));

    figure.appendChild(newImg);
    return figure;
  }

  function simplifyImageBlocks(root) {
    const blockSelectors = [
      '[data-block-type="image"]',
      '.docx-image-block',
      '.image-block',
    ].join(',');

    const blocks = [...root.querySelectorAll(blockSelectors)];
    const processedImgs = new Set();

    for (const block of blocks) {
      const img = block.querySelector('img');
      if (!img || processedImgs.has(img)) continue;
      processedImgs.add(img);

      const figure = buildCleanImageFigure(img);
      block.replaceWith(figure);
    }

    // Standalone imgs not inside simplified blocks
    for (const img of root.querySelectorAll('img')) {
      if (processedImgs.has(img)) continue;
      if (img.closest('.docs-mcp-captured-image')) continue;

      const figure = buildCleanImageFigure(img);
      img.replaceWith(figure);
      processedImgs.add(img);
    }

    // Strip leftover aspect-ratio padding on any remaining wrappers
    root.querySelectorAll('[style*="padding-top"]').forEach((el) => {
      const style = el.getAttribute('style') || '';
      if (/padding-top:\s*[\d.]+%/.test(style) && el.querySelector('img, canvas, svg, video')) {
        el.setAttribute(
          'style',
          style
            .replace(/padding-top:\s*[\d.]+%;?/g, '')
            .replace(/padding-bottom:\s*[\d.]+%;?/g, '')
            .replace(/height:\s*0(px)?;?/g, '')
            .replace(/;\s*;/g, ';')
            .trim()
        );
      }
    });
  }

  async function inlineAllImages(root) {
    for (const img of root.querySelectorAll('img')) {
      await tryInlineImage(img);
    }
  }

  function replaceCanvasWithImage(sourceCanvas, targetContainer) {
    try {
      const dataUrl = sourceCanvas.toDataURL('image/png');
      if (!dataUrl || dataUrl === 'data:,') return false;
      const img = document.createElement('img');
      img.setAttribute('src', dataUrl);
      img.setAttribute('alt', 'canvas snapshot');
      img.setAttribute('data-origin', 'canvas');
      buildInlineStyle(sourceCanvas, img);
      targetContainer.replaceWith(img);
      return true;
    } catch {
      return false;
    }
  }

  function sanitizeElement(el) {
    [...el.attributes].forEach((attr) => {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name === 'srcdoc') {
        el.removeAttribute(attr.name);
      }
    });
  }

  async function cloneNodeWithStyles(sourceNode, sourceRoot) {
    if (sourceNode.nodeType === Node.TEXT_NODE) {
      return sourceNode.cloneNode(false);
    }

    if (sourceNode.nodeType !== Node.ELEMENT_NODE) {
      return null;
    }

    const sourceEl = /** @type {HTMLElement} */ (sourceNode);
    if (SKIP_TAGS.has(sourceEl.tagName)) {
      return null;
    }

    if (sourceEl.tagName === 'CANVAS') {
      const img = document.createElement('img');
      if (replaceCanvasWithImage(sourceEl, img)) {
        return img;
      }
    }

    const clone = /** @type {HTMLElement} */ (sourceEl.cloneNode(false));
    sanitizeElement(clone);

    if (sourceRoot.contains(sourceEl) || sourceEl === sourceRoot) {
      buildInlineStyle(sourceEl, clone);
    }

    if (sourceEl.tagName === 'IMG') {
      await tryInlineImage(clone);
    }

    if (sourceEl.tagName === 'SVG') {
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    }

    if (sourceEl.tagName === 'A') {
      const href = sourceEl.getAttribute('href');
      if (href) clone.setAttribute('href', toAbsoluteUrl(href));
    }

    for (const child of sourceEl.childNodes) {
      const clonedChild = await cloneNodeWithStyles(child, sourceRoot);
      if (clonedChild) clone.appendChild(clonedChild);
    }

    return clone;
  }

  async function buildSnapshotDocument(range, meta) {
    const fragment = range.cloneContents();
    const wrapper = document.createElement('div');
    wrapper.className = 'docs-mcp-snapshot-root';
    wrapper.setAttribute('data-capture-mode', 'html-snapshot');

    for (const child of fragment.childNodes) {
      const cloned = await cloneNodeWithStyles(child, wrapper);
      if (cloned) wrapper.appendChild(cloned);
    }

    // Simplify Feishu image blocks (remove padding-top aspect-ratio hack)
    simplifyImageBlocks(wrapper);
    await inlineAllImages(wrapper);

    const selectedText = normalizeText(range.cloneContents().textContent || range.toString());
    const title = meta.title || selectedText.split('\n').find(Boolean)?.slice(0, 80) || 'Untitled snapshot';

    const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <meta name="docs-mcp-source-url" content="${escapeHtml(meta.sourceUrl || location.href)}" />
  <meta name="docs-mcp-source-title" content="${escapeHtml(meta.sourceTitle || document.title)}" />
  <meta name="docs-mcp-captured-at" content="${escapeHtml(meta.capturedAt || new Date().toISOString())}" />
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px;
      background: #ffffff;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .docs-mcp-snapshot-root {
      max-width: 100%;
      overflow-x: auto;
    }
    .docs-mcp-snapshot-header {
      margin-bottom: 20px;
      padding-bottom: 12px;
      border-bottom: 1px solid #e5e7eb;
      color: #6b7280;
      font-size: 12px;
      line-height: 1.6;
    }
    img, svg, canvas, video { max-width: 100%; height: auto; }
    .docs-mcp-captured-image {
      margin: 12px 0;
      padding: 0;
      max-width: 100%;
    }
    .docs-mcp-captured-image img {
      display: block;
      max-width: 100%;
      height: auto;
      margin: 0 auto;
    }
  </style>
</head>
<body>
  <div class="docs-mcp-snapshot-header">
    <div><strong>Source:</strong> ${escapeHtml(meta.sourceTitle || document.title)}</div>
    <div><strong>URL:</strong> ${escapeHtml(meta.sourceUrl || location.href)}</div>
    <div><strong>Captured:</strong> ${escapeHtml(meta.capturedAt || new Date().toISOString())}</div>
  </div>
  ${wrapper.outerHTML}
</body>
</html>`;

    return {
      snapshotHtml: html,
      selectedText,
      title,
      fragmentHtml: wrapper.outerHTML,
    };
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /** @type {Range | null} */
  let cachedRange = null;
  /** @type {number} */
  let cachedAt = 0;
  const CACHE_TTL_MS = 5 * 60 * 1000;

  function saveSelectionCache() {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return;
    try {
      cachedRange = selection.getRangeAt(0).cloneRange();
      cachedAt = Date.now();
    } catch {
      /* ignore */
    }
  }

  function getActiveRange() {
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0 && !selection.isCollapsed) {
      return selection.getRangeAt(0);
    }
    if (cachedRange && Date.now() - cachedAt < CACHE_TTL_MS) {
      try {
        cachedRange.startContainer?.nodeType;
        return cachedRange;
      } catch {
        cachedRange = null;
      }
    }
    return null;
  }

  async function captureSelectionSnapshot() {
    const range = getActiveRange();
    if (!range) return null;

    const meta = {
      sourceUrl: location.href,
      sourceTitle: cleanTitle(document.title),
      capturedAt: new Date().toISOString(),
    };

    const snapshot = await buildSnapshotDocument(range, meta);
    if (!snapshot.selectedText && !snapshot.fragmentHtml) return null;

    return {
      captureMode: 'html-snapshot',
      sourceUrl: meta.sourceUrl,
      sourceTitle: meta.sourceTitle,
      selectedText: snapshot.selectedText,
      title: snapshot.title,
      snapshotHtml: snapshot.snapshotHtml,
      html: snapshot.fragmentHtml,
      tags: [],
    };
  }

  function getSelectionStatus() {
    const selection = window.getSelection();
    const hasLive = Boolean(selection && selection.rangeCount > 0 && !selection.isCollapsed);
    const hasCached = Boolean(cachedRange && Date.now() - cachedAt < CACHE_TTL_MS);
    const preview = hasLive
      ? normalizeText(selection.toString()).slice(0, 120)
      : hasCached
        ? normalizeText(cachedRange.toString()).slice(0, 120)
        : '';

    return { hasLive, hasCached, preview, cachedAt };
  }

  window.__docsMcpCaptureSelection = captureSelectionSnapshot;
  window.__docsMcpGetSelectionStatus = getSelectionStatus;

  document.addEventListener('selectionchange', saveSelectionCache);
  document.addEventListener('mouseup', saveSelectionCache);
  document.addEventListener('keyup', saveSelectionCache);
})();
