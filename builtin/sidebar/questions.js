import React from '../ui/react.js'
import { ActionButton, SelectControl } from '../ui/controls.js'
import { text } from '../ui/locale.js'

export function conversationQuestions(records) {
  const questions = []
  for (const record of records) {
    const type = record.entry?.event?.type
    if (type === 'user/message') questions.push({ seq: record.seq, text: record.text })
    if (type === 'assistant/message' && questions.length) questions.at(-1).replySeq = record.seq
  }
  return questions
}

export function questionAtPosition(log, questions, destination) {
  const bounds = log.getBoundingClientRect(), target = destination && log.querySelector(`[data-message-seq="${destination.seq}"]`)
  // A short final exchange cannot always align with the top of the log.
  // Keep the requested question selected while its destination stays in view.
  if (target) {
    const selected = target.getBoundingClientRect()
    if (selected.bottom > bounds.top && selected.top < bounds.bottom) return destination.question
  }
  let first = 0, end = questions.length
  // Questions appear in reading order. Find the last one above the reading line.
  while (first < end) {
    const middle = (first + end) >>> 1
    const question = log.querySelector(`[data-message-seq="${questions[middle].seq}"]`)
    if (question && question.getBoundingClientRect().top <= bounds.top + 32) first = middle + 1
    else end = middle
  }
  return questions[Math.max(0, first - 1)]?.seq
}

export function QuestionNavigation({ questions, selected, jump, t, label, target }) {
  if (!questions.length || target === null) return null
  const current = questions.find(item => item.seq === selected || String(item.seq) === selected) || questions[0]
  const name = label ?? text(t, 'workbench.questions')
  const navigation = React.createElement('nav', { className: 'sc-wb-question-nav', 'aria-label': name },
    label && React.createElement('span', { className: 'sc-wb-question-label', 'aria-hidden': true }, label),
    React.createElement(SelectControl, { label: name, value: current.seq,
      searchPlaceholder: text(t, 'workbench.searchQuestions'), emptyText: text(t, 'workbench.noMatchingQuestions'),
      choices: questions.map((item, index) => [item.seq, `${index + 1}. ${item.text.replace(/\s+/g, ' ').trim()}`]),
      onChange: value => jump(value, value) }),
    React.createElement(ActionButton, { type: 'button', disabled: current.replySeq === undefined,
      title: text(t, current.replySeq === undefined ? 'workbench.noReply' : 'workbench.replyHint'),
      onClick: () => jump(current.replySeq, current.seq) }, text(t, 'workbench.viewReply')))
  // Settings can register before the host provides a DOM renderer.
  return target ? require('react-dom').createPortal(navigation, target) : navigation
}
