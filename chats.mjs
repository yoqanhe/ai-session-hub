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

export function chatList(db, { id, linkedOnly, offset = 0, title = "", provider, project = "", fallbackWorkspace = "" } = {}) {
  const rows = db.prepare(`
    WITH latest AS (
      SELECT native, file, modified, row_number() OVER (
        PARTITION BY native ORDER BY modified DESC, file
      ) AS rank FROM visible_sources
    )
    SELECT native,session,modified,s.file,(SELECT path FROM chat_paths WHERE file=s.file) AS workspace,(SELECT title FROM chat_titles WHERE file=s.file) AS savedTitle,
      (SELECT substr(body,1,100) FROM messages WHERE file=s.file AND role='user'
       ORDER BY seq LIMIT 1) AS preview
    FROM latest s LEFT JOIN bindings USING(native)
    WHERE rank=1 AND (?=0 OR session IS NOT NULL) AND (? IS NULL OR session=?)
  `).all(Number(!!linkedOnly),id ?? null,id ?? null)
  if (!rows.length) return rows

  const root = process.env.CODEX_HOME || join(homedir(),'.codex')
  const cursorPath = process.env.HUB_CURSOR_DB ||
    (process.env.HUB_CURSOR_ROOT ? '' : join(homedir(),'Library/Application Support/Cursor/User/globalStorage/state.vscdb'))
  const cursor = cursorPath ? lookup(cursorPath, [
    "SELECT json_extract(value,'$.name') AS name,lastUpdatedAt AS updated,coalesce(isArchived,json_extract(value,'$.isArchived'),0) AS archived FROM composerHeaders WHERE composerId=?",
    "SELECT json_extract(value,'$.name') AS name,lastUpdatedAt AS updated,coalesce(json_extract(value,'$.isArchived'),0) AS archived FROM composerHeaders WHERE composerId=?",
    "SELECT json_extract(value,'$.name') AS name,json_extract(value,'$.lastUpdatedAt') AS updated,coalesce(json_extract(value,'$.isArchived'),0) AS archived FROM cursorDiskKV WHERE key='composerData:' || ?",
  ]) : undefined
  const codex = lookup(join(root,'state_5.sqlite'), [
    'SELECT name,title,coalesce(recency_at_ms,updated_at_ms,updated_at*1000) AS updated,coalesce(archived,0) AS archived FROM threads WHERE id=?',
    'SELECT title,updated_at*1000 AS updated,coalesce(archived,0) AS archived FROM threads WHERE id=?',
    'SELECT title,updated_at*1000 AS updated,0 AS archived FROM threads WHERE id=?',
  ])
  let names
  const visible = []
  try {
    for (const row of rows) {
      const [provider,key] = row.native.split(':')
      const isPaste = key.startsWith('paste-')
      const client = ({cursor,codex})[provider]
      let meta, queryOk = false
      if (!isPaste && client) {
        try { meta = client.query.get(key); queryOk = true }
        catch { /* Locked database or malformed header */ }
      }
      if (!isPaste) {
        if (provider === 'codex' && /(?:^|[\\/])archived_sessions[\\/]/.test(row.file || '')) continue
        if (queryOk && (!meta || Number(meta.archived))) continue
      }
      let title = typeof meta?.name === 'string' && meta.name.trim()
      if (!title && provider === 'codex') {
        names ??= indexNames(root)
        title = names.get(key) || meta?.title?.trim()
      }
      row.title = row.savedTitle || title || row.preview?.split('\n').find(s=>s.trim())?.trim() || '未命名会话'
      delete row.savedTitle
      delete row.file
      row.activity = Number(meta?.updated) || row.modified
      visible.push(row)
    }
  } finally {
    cursor?.db.close()
    codex?.db.close()
  }
  visible.sort((a,b)=>b.activity-a.activity || a.native.localeCompare(b.native))
  if (id||linkedOnly) return visible
  const query = title.trim().toLowerCase()
  const projectQuery = project.trim().toLowerCase()
  return visible.filter(row =>
    (!provider || row.native.startsWith(provider + ':')) &&
    row.title.toLowerCase().includes(query) &&
    (!projectQuery || (row.workspace || fallbackWorkspace).toLowerCase().includes(projectQuery))
  ).slice(offset,offset+40)
}
