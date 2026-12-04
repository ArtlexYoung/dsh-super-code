import React, { memo, useLayoutEffect, useRef, useState } from 'react';
import { QuestionNavigation } from '../../sidebar/questions.js';
import { text } from '../../ui/locale.js';

function readQuestions(rows) {
  const questions = [], targets = new Map();
  for (const row of rows?.children ?? []) {
    const { chatAnchorKey: key, chatFlowKind: kind } = row.dataset;
    if (!key || row.hasAttribute('hidden')) continue;
    if (kind === 'user') {
      const bubble = row.querySelector('[data-message-bubble]') ?? row;
      questions.push({ seq: key, text: bubble.textContent });
      targets.set(key, row);
    }
    if (kind === 'assistant-step' && row.dataset.chatGroupPart !== 'reasoning' && questions.length) {
      questions.at(-1).replySeq = key;
      targets.set(key, row);
    }
  }
  return { questions, targets };
}

export const HostConversation = memo(function HostConversation({ children, historyTarget, t }) {
  const chat = useRef(null), navigate = useRef(null);
  const [questions, setQuestions] = useState([]), [selected, setSelected] = useState(null);

  useLayoutEffect(() => {
    const root = chat.current;
    let rail, flow, rows, scrollport, destination, activeQuestion, frame = 0, historyChanged = false;
    let history = readQuestions(null);

    function select(question) {
      if (question === activeQuestion) return;
      activeQuestion = question;
      setSelected(question);
    }

    function selectAtScrollPosition() {
      if (!scrollport || !history.questions.length) { select(null); return; }
      const bounds = scrollport.getBoundingClientRect();
      const target = history.targets.get(destination)?.getBoundingClientRect();
      if (target && target.bottom > bounds.top && target.top < bounds.bottom) return;
      destination = null;
      let start = 0, end = history.questions.length;
      // Question rows follow the transcript's document order.
      while (start < end) {
        const middle = (start + end) >>> 1;
        const row = history.targets.get(history.questions[middle].seq);
        if (row.getBoundingClientRect().top <= bounds.top + 32) start = middle + 1;
        else end = middle;
      }
      select(history.questions[Math.max(0, start - 1)].seq);
    }

    function refreshHistory() {
      flow = root.querySelector('[data-chat-flow]');
      rows = flow?.querySelector(':scope > [data-slot="conversation.chat.flow"]') ?? flow;
      scrollport = flow?.closest('[data-conversation-scroll]') ?? flow?.parentElement;
      if (flow && !root.contains(rail ?? null)) {
        // The host rail can live beside the scroll content or inside its padding.
        // Its own CSS variable identifies it without a translated label or a hashed class name.
        rail = [...root.querySelectorAll('nav[aria-label]')].find(nav => !flow.contains(nav) &&
          getComputedStyle(nav).getPropertyValue('--turn-rail-band').trim());
        rail?.setAttribute('data-wb-turn-rail', rail.parentElement.parentElement === flow.parentElement ? 'inside' : 'outside');
      }

      history = readQuestions(rows);
      const next = history.questions;
      setQuestions(previous => previous.length === next.length && previous.every((item, index) =>
        item.seq === next[index].seq && item.text === next[index].text && item.replySeq === next[index].replySeq) ? previous : next);
    }

    function schedule(refresh = false) {
      historyChanged ||= refresh;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (historyChanged) {
          historyChanged = false;
          refreshHistory();
        }
        selectAtScrollPosition();
      });
    }

    navigate.current = (key, question) => {
      const row = history.targets.get(key);
      if (!row || !scrollport) return;
      destination = key;
      select(question);
      scrollport.scrollTop += row.getBoundingClientRect().top - scrollport.getBoundingClientRect().top - 24;
    };
    const onScroll = event => { if (event.target === scrollport) schedule(); };
    const observer = new MutationObserver(records => {
      if (!root.contains(rows)) { schedule(true); return; }
      for (const { target, type, addedNodes, attributeName } of records) {
        if (target === rows || target === flow) { schedule(true); return; }
        if (flow.contains(target)) {
          const element = target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement;
          // Streaming changes inside an assistant reply do not change the list of questions.
          if (type === 'attributes' && element.parentElement === rows ||
              element.closest('[data-chat-flow-kind="user"]')?.parentElement === rows) { schedule(true); return; }
          if (attributeName === 'hidden') schedule();
        } else if (!root.contains(rail ?? null) && [...addedNodes].some(node =>
          node.nodeType === Node.ELEMENT_NODE && (node.matches('nav[aria-label]') || node.querySelector('nav[aria-label]')))) {
          schedule(true); return;
        }
      }
    });
    observer.observe(root, { childList: true, characterData: true, subtree: true, attributes: true,
      attributeFilter: ['hidden', 'data-chat-anchor-key', 'data-chat-flow-kind', 'data-chat-group-part'] });
    root.addEventListener('scroll', onScroll, true);
    refreshHistory();
    selectAtScrollPosition();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      root.removeEventListener('scroll', onScroll, true);
      rail?.removeAttribute('data-wb-turn-rail');
      navigate.current = null;
    };
  }, []);

  return <><QuestionNavigation target={historyTarget} questions={questions} selected={selected} jump={(...args) => navigate.current?.(...args)}
    label={text(t, 'workbench.conversationHistory')} t={t} />
    <div ref={chat} className="sc-wb-conversation sc-wb-host-chat" data-sidebar-chat="">{children}</div>
  </>;
});
