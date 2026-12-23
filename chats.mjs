import { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'

// Native metadata is optional. Never create or migrate client databases.
function lookup(path, queries) {
  let db
  try {
    db = new DatabaseSync(path, { readOnly: true })
    for (const sql of queries) {
      try {
        const query = db.prepare(sql)
        return { db, query }
      } catch { /* Older client schema */ }
    }
  } catch { /* Client not installed or inaccessible */ }
  db?.close()
}

function indexNames(root) {
  const names = new Map()
  try {
    for (const line of readFileSync(join(root,'session_index.jsonl'),'utf8').split('\n')) {
      try {
        const row = JSON.parse(line)
        if (row.thread_name?.trim()) names.set(row.id,row.thread_name.trim())
      } catch { /* Incomplete line */ }
    }
  } catch { /* Optional index */ }
  return names
}

export function chatList(db, { id, linkedOnly, offset = 0, title = "", provider } = {}) {
  const rows = db.prepare(`
    WITH latest AS (
      SELECT native, file, modified, row_number() OVER (
        PARTITION BY native ORDER BY modified DESC, file
      ) AS rank FROM visible_sources
    )
    SELECT native,session,modified,(SELECT path FROM chat_paths WHERE file=s.file) AS workspace,(SELECT title FROM chat_titles WHERE file=s.file) AS savedTitle,
      (SELECT substr(body,1,100) FROM messages WHERE file=s.file AND role='user'
       ORDER BY seq LIMIT 1) AS preview
    FROM latest s LEFT JOIN bindings USING(native)
    WHERE rank=1 AND (?=0 OR session IS NOT NULL) AND (? IS NULL OR session=?)
  `).all(Number(!!linkedOnly),id ?? null,id ?? null)
  if (!rows.length) return rows

  const root = process.env.CODEX_HOME || join(homedir(),'.codex')
  const cursor = lookup(process.env.HUB_CURSOR_DB ||
    join(homedir(),'Library/Application Support/Cursor/User/globalStorage/state.vscdb'), [
    "SELECT json_extract(value,'$.name') AS name,lastUpdatedAt AS updated FROM composerHeaders WHERE composerId=?",
    "SELECT json_extract(value,'$.name') AS name,json_extract(value,'$.lastUpdatedAt') AS updated FROM cursorDiskKV WHERE key='composerData:' || ?",
  ])
  const codex = lookup(join(root,'state_5.sqlite'), [
    'SELECT name,title,coalesce(recency_at_ms,updated_at_ms,updated_at*1000) AS updated FROM threads WHERE id=?',
    'SELECT title,updated_at*1000 AS updated FROM threads WHERE id=?',
  ])
  let names
  try {
    for (const row of rows) {
      const [provider,key] = row.native.split(':')
      let meta
      try { meta = ({cursor,codex})[provider]?.query.get(key) }
      catch { /* Locked database or malformed header */ }
      let title = typeof meta?.name === 'string' && meta.name.trim()
      if (!title && provider === 'codex') {
        names ??= indexNames(root)
        title = names.get(key) || meta?.title?.trim()
      }
      row.title = row.savedTitle || title || row.preview?.split('\n').find(s=>s.trim())?.trim() || '未命名会话'
      delete row.savedTitle
      row.activity = Number(meta?.updated) || row.modified
    }
  } finally {
    cursor?.db.close()
    codex?.db.close()
  }
  rows.sort((a,b)=>b.activity-a.activity || a.native.localeCompare(b.native))
  if (id||linkedOnly) return rows
  const query = title.trim().toLowerCase()
  return rows.filter(row =>
    (!provider || row.native.startsWith(provider + ':')) &&
    row.title.toLowerCase().includes(query)
  ).slice(offset,offset+40)
}
