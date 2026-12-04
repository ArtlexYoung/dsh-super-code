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
  const textWidths = new WeakMap();
  const range = document.createRange();
  let frame = 0;
  let refitAll = true;
  let typography = layout.snapshot().conversationText;
  let composer = null, transcript = null;
  let removed = false;

  function writeVariable(name, value) {
    if (pane.style.getPropertyValue(name) !== value) pane.style.setProperty(name, value);
  }

  function updateAnswerInset() {
    const inset = typography.answerInset;
    pane.toggleAttribute('data-wb-inset-manual', inset !== null);
    if (inset === null) pane.style.removeProperty('--wb-conversation-inset');
    else writeVariable('--wb-conversation-inset', `${inset}px`);

    const nextComposer = inset === null ? null : pane.querySelector('.sc-wb-host-chat [data-composer-card]');
    // Process groups nest their own data-chat-flow lists inside the transcript.
    const nextTranscript = inset === null ? null : pane.querySelector('.sc-wb-host-chat [data-chat-flow]')?.parentElement ?? null;
    for (const [previous, next] of [[composer, nextComposer], [transcript, nextTranscript]]) {
      if (previous === next) continue;
      if (previous) resize.unobserve(previous);
      if (next) resize.observe(next);
    }
    if (transcript !== nextTranscript) {
      transcript?.removeAttribute('data-wb-chat-transcript');
      nextTranscript?.setAttribute('data-wb-chat-transcript', '');
    }
    composer = nextComposer;
    transcript = nextTranscript;
    const aligned = Boolean(composer?.clientWidth && transcript?.clientWidth);
    pane.toggleAttribute('data-wb-inset-aligned', aligned);
    if (!aligned) return;

    // Both host nodes share the conversation's scrollport. Measure the card
    // itself so capped widths and scrollbar gutters stay included.
    const card = composer.getBoundingClientRect();
    const left = transcript.getBoundingClientRect().left + transcript.clientLeft;
    const right = left + transcript.clientWidth;
    writeVariable('--wb-transcript-left', `${Math.max(0, card.left - left + inset)}px`);
    writeVariable('--wb-transcript-right', `${Math.max(0, right - card.right + inset)}px`);
  }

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
        if (!diagrams.has(element)) element.setAttribute(diagramAttribute, '');
        textWidths.delete(element);
        diagrams.add(element);
        toFit.add(element);
      } else if (diagrams.delete(element)) {
        element.removeAttribute(diagramAttribute);
        element.style.removeProperty(diagramSize);
      }
    }
    changed.clear();
    if (removed) {
      for (const element of diagrams) if (!pane.contains(element)) diagrams.delete(element);
      removed = false;
    }
    const realign = typography.answerInset !== null && (!pane.contains(composer) || !pane.contains(transcript));
    if (!refitAll && !realign && !toFit.size) return;
    const paneWidth = pane.clientWidth;
    if (!paneWidth) return;

    if (refitAll) {
      const hostStyle = getComputedStyle(hostContent);
      const preferredWidth = parseFloat(hostStyle.getPropertyValue('--dsh-chat-user-width'));
      const columnWidth = parseFloat(hostStyle.getPropertyValue('--dsh-conversation-column-width')) || hostContent.clientWidth;
      const referenceWidth = preferredWidth > 0 ? preferredWidth : Math.max(680, Math.min(columnWidth * .64, 920));
      const scale = Math.min(1, paneWidth / referenceWidth);
      const hostFontSize = parseFloat(hostStyle.getPropertyValue('--dsh-content-font-size')) || 14;
      const fontSize = typography.fontSize ?? Math.min(hostFontSize, Math.max(12, hostFontSize * scale));
      const lineHeight = typography.lineHeight ?? 1.4 + .3 * scale;
      writeVariable('--wb-conversation-scale', String(scale));
      writeVariable('--wb-conversation-font-size', `${fontSize}px`);
      writeVariable('--wb-conversation-line-height', String(lineHeight));
      writeVariable('--wb-diagram-manual-scale', String(typography.fontSize === null ? 1 : fontSize / hostFontSize));
      pane.toggleAttribute('data-wb-diagram-manual', typography.fontSize !== null);
      if (typography.fontSize === null) pane.style.removeProperty('--wb-conversation-manual-secondary');
      else writeVariable('--wb-conversation-manual-secondary', `${fontSize - 1}px`);
      pane.toggleAttribute('data-wb-scaled-conversation', scale < 1 || typography.fontSize !== null || typography.lineHeight !== null);
      for (const element of diagrams) toFit.add(element);
    }
    if (refitAll || realign) updateAnswerInset();
    refitAll = false;
    if (!toFit.size) return;

    const fitted = [];
    for (const element of toFit) {
      const width = element.clientWidth;
      if (!width) continue;
      const style = getComputedStyle(element);
      const available = width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const font = [style.fontFamily, style.fontWeight, style.fontStyle, style.letterSpacing].join('|');
      let measurement = textWidths.get(element);
      if (measurement?.font !== font) {
        range.selectNodeContents(element.querySelector(':scope > code') ?? element);
        const units = range.getBoundingClientRect().width / parseFloat(style.fontSize);
        if (units <= 0) continue;
        measurement = { font, units }; textWidths.set(element, measurement);
      }
      if (available <= 2) continue;
      fitted.push([element, `${(available - 2) / measurement.units}px`]);
    }
    for (const [element, size] of fitted) if (element.style.getPropertyValue(diagramSize) !== size) element.style.setProperty(diagramSize, size);
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  function refit() {
    refitAll = true;
    schedule();
  }
  function fontsLoaded() {
    for (const element of diagrams) textWidths.delete(element);
    refit();
  }

  const messages = new MutationObserver(records => {
    for (const record of records) {
      collect(record.target);
      if (diagrams.size && !removed) {
        for (const node of record.removedNodes) if (node.nodeType === Node.ELEMENT_NODE) { removed = true; break; }
      }
      for (const node of record.addedNodes) collect(node, true);
    }
    if (changed.size || removed || typography.answerInset !== null && (!pane.contains(composer) || !pane.contains(transcript))) schedule();
  });
  const settings = new MutationObserver(refit);
  const styleChanges = { attributes: true, attributeFilter: ['style'] };
  settings.observe(hostContent, styleChanges);
  // ConversationWidthControls publishes its resolved preference on the outer frame.
  if (hostContent.parentElement) settings.observe(hostContent.parentElement, styleChanges);
  settings.observe(document.body, { attributes: true, attributeFilter: ['style', 'class'] });
  const widths = new WeakMap();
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
  document.fonts?.addEventListener('loadingdone', fontsLoaded);
  messages.observe(pane, { childList: true, characterData: true, subtree: true });
  collect(pane, true);
  update();

  return () => {
    cancelAnimationFrame(frame);
    messages.disconnect();
    settings.disconnect();
    resize.disconnect();
    transcript?.removeAttribute('data-wb-chat-transcript');
    pane.removeAttribute('data-wb-inset-manual');
    pane.removeAttribute('data-wb-inset-aligned');
    for (const variable of ['--wb-conversation-inset', '--wb-transcript-left', '--wb-transcript-right']) pane.style.removeProperty(variable);
    unsubscribe();
    document.fonts?.removeEventListener('loadingdone', fontsLoaded);
  };
}
