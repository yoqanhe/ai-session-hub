// Line-level diff used by the Monaco wrapper. Monaco's own diff runs in a
// web worker, which is unavailable under file:// in WKWebView, so the
// wrapper computes change ranges here and paints them as decorations.
// Ranges are 0-based, half-open: { origStart, origEnd, modStart, modEnd }.

function splitLines(text) {
  return String(text ?? '').split('\n')
}

function myersOps(a, b) {
  const n = a.length
  const m = b.length
  const max = n + m
  if (!max) return []
  const offset = max
  const v = new Array(2 * max + 1).fill(0)
  const trace = []
  let foundD = -1
  outer:
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      let x
      if (k === -d || (k !== d && v[k - 1 + offset] < v[k + 1 + offset])) x = v[k + 1 + offset]
      else x = v[k - 1 + offset] + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) { x++; y++ }
      v[k + offset] = x
      if (x >= n && y >= m) { foundD = d; break outer }
    }
  }
  if (foundD < 0) return []
  const ops = []
  let x = n
  let y = m
  for (let d = foundD; d > 0; d--) {
    const vv = trace[d]
    const k = x - y
    let prevK
    if (k === -d || (k !== d && vv[k - 1 + offset] < vv[k + 1 + offset])) prevK = k + 1
    else prevK = k - 1
    const prevX = vv[prevK + offset]
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) { ops.push({ type: 'eq' }); x--; y-- }
    if (y === prevY) { ops.push({ type: 'del' }); x-- }
    else { ops.push({ type: 'ins' }); y-- }
  }
  while (x > 0 && y > 0) { ops.push({ type: 'eq' }); x--; y-- }
  return ops.reverse()
}

export function computeLineChanges(originalText, modifiedText) {
  const a = splitLines(originalText)
  const b = splitLines(modifiedText)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let aEnd = a.length
  let bEnd = b.length
  while (aEnd > start && bEnd > start && a[aEnd - 1] === b[bEnd - 1]) { aEnd--; bEnd-- }
  if (aEnd <= start && bEnd <= start) return []
  const midA = a.slice(start, aEnd)
  const midB = b.slice(start, bEnd)
  // Very large rewrites: treat the trimmed middle as one change region
  // rather than paying quadratic Myers cost.
  if (midA.length + midB.length > 6000) {
    return [{ origStart: start, origEnd: aEnd, modStart: start, modEnd: bEnd }]
  }
  const ops = myersOps(midA, midB)
  const changes = []
  let ai = start
  let bi = start
  let cur = null
  for (const op of ops) {
    if (op.type === 'eq') {
      if (cur) { changes.push(cur); cur = null }
      ai++; bi++
    } else {
      if (!cur) cur = { origStart: ai, origEnd: ai, modStart: bi, modEnd: bi }
      if (op.type === 'del') { ai++; cur.origEnd = ai }
      else { bi++; cur.modEnd = bi }
    }
  }
  if (cur) changes.push(cur)
  return changes
}
