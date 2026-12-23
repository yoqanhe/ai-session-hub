import { countTokens } from 'gpt-tokenizer/encoding/o200k_base'

// Treat special-token-looking text in transcripts as ordinary user content.
const options = { disallowedSpecial: new Set(), allowedSpecial: new Set() }
export const tokens = value => countTokens(JSON.stringify(value), options)

export function restore({ workspace, task, point, state, mode, limit, history }) {
  const result = {
    mode, budget: { limit, truncated: false },
    task: { id: task.id, revision: task.revision, archived: task.archived },
    point: point && { agent: point.agent, created: point.created, revision: point.revision, summary: '' },
    chats: [],
  }
  const fits = () => tokens(result) <= limit
  // Keep the longest fitting prefix without splitting surrogate pairs.
  function fill(obj, key, value) {
    obj[key] = value
    if (fits()) return true
    result.budget.truncated = true
    const chars = Array.from(value)
    let low = 0, high = chars.length
    while (low < high) {
      const mid = Math.ceil((low + high) / 2)
      obj[key] = chars.slice(0, mid).join('') + '…'
      if (fits()) low = mid
      else high = mid - 1
    }
    if (low) obj[key] = chars.slice(0, low).join('') + '…'
    else delete obj[key]
    return false
  }
  if (point) fill(result.point, 'summary', point.summary)
  fill(result.task, 'title', task.title)
  if (mode !== 'lite') {
    if (state) {
      result.state = { head: state.head }
      if (!fits()) {
        delete result.state
        result.budget.truncated = true
      } else fill(result.state, 'status', state.status)
    } else result.state = null
    if (!fits()) delete result.state
    fill(result, 'workspace', workspace)
  }
  if (history) {
    const groups = new Map()
    for (const { native, role, body, time, clipped } of history) {
      let chat = groups.get(native)
      if (!chat) {
        chat = { native, messages: [] }
        groups.set(native, chat)
        result.chats.push(chat)
      }
      const message = { role, time }
      chat.messages.unshift(message)
      if (clipped) result.budget.truncated = true
      if (!fill(message, 'body', body)) {
        if (!message.body) chat.messages.shift()
        if (!chat.messages.length) result.chats.pop()
        break
      }
    }
  }
  if (!fits()) throw Error('Token budget too small for task metadata')
  return result
}
