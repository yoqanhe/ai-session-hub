import {extraRoots,harness,memoryId,textContent} from './providers.mjs'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createInterface } from 'node:readline'

function* files(root) {
  if (!fs.existsSync(root)) return
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name)
    if (entry.isDirectory()) yield* files(file)
    else if (entry.isFile() && (file.endsWith('.jsonl') || entry.name==='session.v4.jsonl.zstd')) yield file
  }
}

function matches(cwd, workspace) {
  try {
    return path.isAbsolute(cwd) && fs.realpathSync(cwd) === workspace
  } catch {
    return false
  }
}

function extract(row, provider) {
  let item = row.message
  let role = row.role
  if (provider === 'codex') {
    if (row.type !== 'event_msg') return
    const event = row.payload
    if (event?.type === 'item_completed') {
      item = event.item
      role = { UserMessage: 'user', AgentMessage: 'assistant' }[item?.type]
    } else {
      item = { content: event?.message }
      role = { user_message: 'user', agent_message: 'assistant' }[event?.type]
    }
  }
  if (!['user', 'assistant'].includes(role) || item?.phase === 'commentary')
    return
  const parts = Array.isArray(item?.content) ? item.content : [item?.content]
  let body = parts
    .map((p) => (typeof p === 'string' ? p : p?.text))
    .filter(
      (t) =>
        typeof t === 'string' &&
        !/^\s*(<environment_context>|<permissions instructions>|# AGENTS.md instructions|The following is the Codex agent history)/.test(
          t,
        ),
    )
    .join('\n')
    .trim()
  if (role === 'user')
    body =
      body.match(/<user_query>([\s\S]*?)<\/user_query>/)?.[1].trim() ?? body
  if (!body) return
  return { role, body, time: Date.parse(row.timestamp) || null }
}

async function parse(file, provider, workspace) {
  if(provider==='deepseek')return harness(file,workspace)
  let title
  const stream = fs.createReadStream(file, { encoding: 'utf8' })
  const lines = createInterface({ input: stream, crlfDelay: Infinity })
  let nativeId = provider === 'cursor' ? path.basename(file, '.jsonl') : null
  let active = true
  const messages = []
  try {
    for await (const line of lines) {
      let row
      try {
        row = JSON.parse(line)
      } catch {
        continue
      }
      if (!row) continue
      if(provider==='trae'){
        nativeId=memoryId(file)
        const time=Date.parse(row.message_summary_time)||null
        for(const [role,value] of [['user',row.intent],['assistant',row.outcome]]){
          if(typeof value==='string'&&value.trim())messages.push({role,body:value.trim(),time})
        }
        continue
      }
      if(provider==='claude'||provider==='qoder'){
        if(typeof row.customTitle==='string')title=row.customTitle
        if(row.isSidechain||row.isMeta||row.isCompactSummary||!['user','assistant'].includes(row.type))continue
        if(row.cwd&&!matches(row.cwd,workspace))continue
        if(!nativeId){
          if(!matches(row.cwd,workspace))continue
          nativeId=row.sessionId||path.basename(file,'.jsonl')
        }
        if(row.sessionId&&row.sessionId!==nativeId)continue
        const body=textContent(row.message?.content)
        if(body&&!/^<(local-command|command-name|system-reminder)/.test(body))
          messages.push({role:row.type,body,time:Date.parse(row.timestamp)||null})
        continue
      }
      if (provider === 'codex' && !nativeId) {
        const meta = row.payload
        if (
          row.type !== 'session_meta' ||
          !matches(meta?.cwd, workspace) ||
          meta.parent_thread_id ||
          meta.source?.subagent
        )
          return
        nativeId = meta.id || meta.session_id
        if (!nativeId) return
        continue
      }
      if (row.type === 'turn_context' && row.payload?.cwd)
        active = matches(row.payload.cwd, workspace)
      if (!active) continue
      const message = extract(row, provider)
      if (message) messages.push(message)
    }
  } finally {
    stream.destroy()
  }
  if (nativeId && messages.length)
    return { id: provider + ':' + nativeId, messages, title }
}

// Only a first user turn with the exact desktop resume command identifies a handoff.
function linkResume(db,native,body,task){
  if(!/^(cursor|codex):(?!paste-)[\w-]+$/.test(native))return
  const text=body?.trim().replaceAll('\r\n','\n')
  const cursor=native.startsWith('cursor:')
  const command=cursor?text?.replace(/\n任务主题：「[^\n]*」$/,''):text?.replace(/^任务主题：「[^\n]*」\n/,'')
  if(!command?.startsWith(cursor?'/':'$'))return
  const match=command.slice(1).match(/^session resume ([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})(?: --(?:lite|default|full))?$/i)
  if(!match || (task && match[1]!==task))return
  db.prepare(`INSERT OR IGNORE INTO bindings(native,session)
    SELECT ?,id FROM sessions WHERE id=? AND archived=0
    AND NOT EXISTS(SELECT 1 FROM manual_unlinks WHERE native=?)`).run(native,match[1],native)
}

export async function sync(db, workspace, native, linkTask) {
  const codex = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
  const cursor =
    process.env.HUB_CURSOR_ROOT || path.join(os.homedir(), '.cursor/projects')
  const roots = [
    [
      'cursor',
      path.join(
        cursor,
        workspace.slice(1).replaceAll('/', '-'),
        'agent-transcripts',
      ),
    ],
    ['codex', path.join(codex, 'sessions')],
    ['codex', path.join(codex, 'archived_sessions')],
    ...(!linkTask&&(!native||/^(claude|qoder):/.test(native))?extraRoots(workspace):[]),
  ]
  const known = db.prepare('SELECT stamp FROM sources WHERE file=?')
  const add = db.prepare(
    'INSERT INTO messages(file,seq,role,body,time) VALUES(?,?,?,?,?)',
  )
  let changed = 0
  const skipped = []
  for (const [provider, root] of roots) {
    if(linkTask && !['cursor','codex'].includes(provider))continue
    if (native && !native.startsWith(provider + ':')) continue
    for (const file of files(root)) {
      if(provider==='deepseek'&&!file.endsWith('/session.v4.jsonl.zstd'))continue
      if(provider==='trae'&&!memoryId(file))continue
      if(provider==='qoder'&&!file.includes('/transcript/'))continue
      if (native) {
        const id = native.split(':')[1]
        const name = path.basename(file, '.jsonl')
        if (name !== id && !(provider === 'codex' && name.endsWith('-' + id))) continue
      }
      if (file.includes('/subagents/')) continue
      try {
        const stat = fs.statSync(file)
        const stamp = stat.size + ':' + stat.mtimeMs
        if (known.get(file)?.stamp === stamp) continue
        let data
        try {data=await parse(file,provider,workspace)}
        catch(error){
          if(provider!=='deepseek')throw error
          skipped.push(path.basename(path.dirname(file)))
          continue
        }
        if(!data&&(!['cursor','codex'].includes(provider)||db.prepare('SELECT path FROM chat_paths WHERE file=?').get(file)?.path!==workspace))continue
        if (native && data?.id !== native) continue
        const latest = fs.statSync(file)
        if (latest.size !== stat.size || latest.mtimeMs !== stat.mtimeMs)
          continue
        db.exec('BEGIN IMMEDIATE')
        try {
          db.prepare('DELETE FROM sources WHERE file=?').run(file)
          if (data) {
            db.prepare('INSERT INTO sources VALUES(?,?,?,?)').run(
              file,
              data.id,
              stamp,
              stat.mtimeMs,
            )
            db.prepare('INSERT OR REPLACE INTO chat_paths VALUES(?,?)').run(file,workspace)
            if(data.title)db.prepare('INSERT OR REPLACE INTO chat_titles VALUES(?,?)').run(file,data.title)
            data.messages.forEach((m, i) =>
              add.run(file, i, m.role, m.body, m.time),
            )
            linkResume(db,data.id,data.messages.find(m=>m.role==='user')?.body,linkTask)
            changed++
          }
          db.exec('COMMIT')
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      } catch (error) {
        if (!['ENOENT', 'EPERM', 'EACCES'].includes(error.code)) throw error
        skipped.push(path.basename(file))
      }
    }
  }
  // Include already indexed rollouts created by older desktop versions.
  if(!native){
    const rows=db.prepare(`SELECT native,(SELECT body FROM messages m WHERE m.file=s.file
      AND role='user' ORDER BY seq LIMIT 1) AS body FROM visible_sources s
      WHERE (native LIKE 'codex:%' OR native LIKE 'cursor:%')
      AND NOT EXISTS(SELECT 1 FROM bindings b WHERE b.native=s.native)`).all()
    for(const row of rows)linkResume(db,row.native,row.body,linkTask)
  }
  return { changed, skipped }
}
