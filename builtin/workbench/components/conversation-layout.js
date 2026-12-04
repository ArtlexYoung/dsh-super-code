const diagramCandidates = 'p, pre, [data-message-bubble] > span';
const diagramAttribute = 'data-wb-diagram';
const diagramSize = '--wb-diagram-size';

function isBoxDiagram(text) {
  return /^[\t ]*[┌┏╭╔][^\r\n]*[─━═][^\r\n]*[┐┓╮╗]/mu.test(text) &&
    /^[\t ]*[└┗╰╚][^\r\n]*[─━═][^\r\n]*[┘┛╯╝]/mu.test(text);
}

export function adaptSidebarConversation(pane, layout) {
  const workbench = pane.closest('.sc-wb-main');
  const hostContent = pane.closest('[data-conversation-content]') ?? workbench;
  const diagrams = new Set(), changed = new Set();
  const range = document.createRange();
  let frame = 0;
  let refitAll = true;
  let typography = layout.snapshot().conversationText;
  let scale = 1, hostFontSize = 14;

  function collect(node, subtree = false) {
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!element) return;
    const candidate = element.closest(diagramCandidates);
    if (candidate && pane.contains(candidate)) changed.add(candidate);
    if (subtree && node === element) {
      for (const child of element.querySelectorAll(diagramCandidates)) changed.add(child);
    }
  }

  function update() {
    frame = 0;
    const toFit = new Set();
    for (const element of changed) {
      const isDiagram = pane.contains(element) && !element.closest('[contenteditable], textarea') &&
        isBoxDiagram(element.textContent);
      if (isDiagram) {
        element.setAttribute(diagramAttribute, '');
        diagrams.add(element);
        toFit.add(element);
      } else if (diagrams.delete(element)) {
        element.removeAttribute(diagramAttribute);
        element.style.removeProperty(diagramSize);
      }
    }
    changed.clear();
    for (const element of diagrams) {
      if (!pane.contains(element)) diagrams.delete(element);
    }
    if (!pane.clientWidth) return;

    if (refitAll) {
      const hostStyle = getComputedStyle(hostContent);
      const preferredWidth = parseFloat(hostStyle.getPropertyValue('--dsh-chat-user-width'));
      const columnWidth = parseFloat(hostStyle.getPropertyValue('--dsh-conversation-column-width')) || hostContent.clientWidth;
      const referenceWidth = preferredWidth > 0 ? preferredWidth : Math.max(680, Math.min(columnWidth * .64, 920));
      scale = Math.min(1, pane.clientWidth / referenceWidth);
      hostFontSize = parseFloat(hostStyle.getPropertyValue('--dsh-content-font-size')) || 14;
      const fontSize = typography.fontSize ?? Math.min(hostFontSize, Math.max(12, hostFontSize * scale));
      const lineHeight = typography.lineHeight ?? 1.4 + .3 * scale;
      pane.style.setProperty('--wb-conversation-scale', String(scale));
      pane.style.setProperty('--wb-conversation-font-size', `${fontSize}px`);
      pane.style.setProperty('--wb-conversation-line-height', String(lineHeight));
      if (typography.fontSize === null) pane.style.removeProperty('--wb-conversation-manual-secondary');
      else pane.style.setProperty('--wb-conversation-manual-secondary', `${fontSize - 1}px`);
      pane.toggleAttribute('data-wb-scaled-conversation', scale < 1 || typography.fontSize !== null || typography.lineHeight !== null);
      for (const element of diagrams) toFit.add(element);
      refitAll = false;
    }
    if (!toFit.size) return;

    // Read the unwrapped glyph widths at the reference font size before applying the fit.
    for (const element of toFit) element.style.removeProperty(diagramSize);
    const fitted = [];
    for (const element of toFit) {
      if (!element.clientWidth) continue;
      const style = getComputedStyle(element);
      const available = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      range.selectNodeContents(element.querySelector(':scope > code') ?? element);
      const textWidth = range.getBoundingClientRect().width;
      if (available <= 2 || textWidth <= 0) continue;
      const baseSize = parseFloat(style.fontSize);
      const minimum = element.matches('pre') ? 10 : 12;
      const preferredScale = typography.fontSize === null
        ? Math.min(1, Math.max(Math.min(minimum, baseSize) / baseSize, scale))
        : typography.fontSize / hostFontSize;
      fitted.push([element, baseSize * Math.min(preferredScale, (available - 2) / textWidth)]);
    }
    for (const [element, size] of fitted) element.style.setProperty(diagramSize, `${size}px`);
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  function refit() {
    refitAll = true;
    schedule();
  }

  const messages = new MutationObserver(records => {
    for (const record of records) {
      collect(record.target);
      for (const node of record.addedNodes) collect(node, true);
    }
    schedule();
  });
  const settings = new MutationObserver(refit);
  const styleChanges = { attributes: true, attributeFilter: ['style'] };
  settings.observe(hostContent, styleChanges);
  // ConversationWidthControls publishes its resolved preference on the outer frame.
  if (hostContent.parentElement) settings.observe(hostContent.parentElement, styleChanges);
  settings.observe(document.body, { attributes: true, attributeFilter: ['style', 'class'] });
  const widths = new Map();
  const resize = new ResizeObserver(entries => {
    for (const { target, contentRect: { width } } of entries) {
      if (widths.get(target) === width) continue;
      widths.set(target, width);
      refit();
    }
  });
  resize.observe(pane);
  resize.observe(hostContent);
  const unsubscribe = layout.subscribe(() => {
    const next = layout.snapshot().conversationText;
    if (typography === next) return;
    typography = next;
    refit();
  });
  document.fonts?.addEventListener('loadingdone', refit);
  messages.observe(pane, { childList: true, characterData: true, subtree: true });
  collect(pane, true);
  update();

  return () => {
    cancelAnimationFrame(frame);
    messages.disconnect();
    settings.disconnect();
    resize.disconnect();
    unsubscribe();
    document.fonts?.removeEventListener('loadingdone', refit);
  };
}
