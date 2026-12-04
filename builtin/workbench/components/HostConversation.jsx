import React, { useLayoutEffect, useRef, useState } from 'react';
import { QuestionNavigation } from '../../sidebar/questions.js';
import { text } from '../../ui/locale.js';

function readQuestions(flow) {
  const questions = [], targets = new Map();
  const rows = flow?.querySelector(':scope > [data-slot="conversation.chat.flow"]') ?? flow;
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

export function HostConversation({ children, historyTarget, t }) {
  const chat = useRef(null), navigate = useRef(null);
  const [questions, setQuestions] = useState([]), [selected, setSelected] = useState(null);

  useLayoutEffect(() => {
    const root = chat.current;
    let rail, scrollport, destination, frame = 0;
    let history = readQuestions(null);

    function selectAtScrollPosition() {
      if (!scrollport || !history.questions.length) return;
      const bounds = scrollport.getBoundingClientRect();
      const target = history.targets.get(destination)?.getBoundingClientRect();
      if (target && target.bottom > bounds.top && target.top < bounds.bottom) return;
      destination = null;
      const current = history.questions.findLast(({ seq }) => history.targets.get(seq).getBoundingClientRect().top <= bounds.top + 32);
      setSelected((current ?? history.questions[0]).seq);
    }

    function refresh() {
      frame = 0;
      const flow = root.querySelector('[data-chat-flow]');
      scrollport = flow?.closest('[data-conversation-scroll]') ?? flow?.parentElement;
      if (flow && !root.contains(rail ?? null)) {
        // The host rail can live beside the scroll content or inside its padding.
        // Its own CSS variable identifies it without a translated label or a hashed class name.
        rail = [...root.querySelectorAll('nav[aria-label]')].find(nav => !flow.contains(nav) &&
          getComputedStyle(nav).getPropertyValue('--turn-rail-band').trim());
        rail?.setAttribute('data-wb-turn-rail', rail.parentElement.parentElement === flow.parentElement ? 'inside' : 'outside');
      }

      history = readQuestions(flow);
      const next = history.questions;
      setQuestions(previous => previous.length === next.length && previous.every((item, index) =>
        item.seq === next[index].seq && item.text === next[index].text && item.replySeq === next[index].replySeq) ? previous : next);
      selectAtScrollPosition();
    }

    navigate.current = (key, question) => {
      const row = history.targets.get(key);
      if (!row || !scrollport) return;
      destination = key;
      setSelected(question);
      scrollport.scrollTop += row.getBoundingClientRect().top - scrollport.getBoundingClientRect().top - 24;
    };
    const onScroll = event => { if (event.target === scrollport) selectAtScrollPosition(); };
    const observer = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(refresh); });
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    root.addEventListener('scroll', onScroll, true);
    refresh();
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
}
