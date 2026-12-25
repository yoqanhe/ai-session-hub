import {schema,contextStatus,configureContext,promptContext,validateFilter} from './context.mjs'
import {clients} from './providers.mjs'
import { chatList } from './chats.mjs'
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { z } from 'zod'
import { sync as indexChats } from './history.mjs'
import {treeSchema,projectFor,managedPaths,worktree} from './worktree.mjs'

async function sync(db,workspace,native,task){
  const result={changed:0,skipped:[]}
  for(const path of db.projectPaths??[workspace]){
    const row=await indexChats(db,path,native,task)
    result.changed+=row.changed
    result.skipped.push(...row.skipped)
  }
  return result
}

process.umask(0o077)
const root = process.env.HUB_HOME || join(homedir(), '.ai-session-hub')

function dbFile(workspace){return join(root,createHash("sha256").update(workspace).digest("hex")+".db")}
function open(workspace) {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(dbFile(workspace))
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA foreign_keys=ON;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS sources(file TEXT PRIMARY KEY, native TEXT, stamp TEXT, modified REAL);
    CREATE TABLE IF NOT EXISTS chat_titles(file TEXT PRIMARY KEY REFERENCES sources(file) ON DELETE CASCADE,title TEXT);
    CREATE TABLE IF NOT EXISTS messages(file TEXT REFERENCES sources ON DELETE CASCADE,
      seq INTEGER, role TEXT, body TEXT, time INTEGER, PRIMARY KEY(file,seq));
    CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, title TEXT, revision INTEGER DEFAULT 0,
      updated INTEGER, archived INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS checkpoint_positions(session TEXT REFERENCES sessions ON DELETE CASCADE,
      native TEXT, revision INTEGER, position INTEGER, PRIMARY KEY(session,native));
    CREATE TABLE IF NOT EXISTS bindings(native TEXT PRIMARY KEY, session TEXT REFERENCES sessions);
    CREATE TABLE IF NOT EXISTS manual_unlinks(native TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS points(session TEXT REFERENCES sessions, revision INTEGER,
      agent TEXT, summary TEXT, state TEXT, created INTEGER, PRIMARY KEY(session,revision));
  `)
  schema(db)
  treeSchema(db)
  // One connection per request. Check each path once, even for long transcripts.
  // Missing files are hidden, never purged (moves and unavailable volumes can be temporary).
  const visibility = new Map()
  db.function('source_visible', file => {
    if (!file.startsWith('/')) return 1 // pasted chats have no backing file
    if (!visibility.has(file)) {
      try {
        visibility.set(file,Number(statSync(file).isFile()))
      } catch (error) {
        visibility.set(file,Number(!['ENOENT','ENOTDIR'].includes(error.code)))
      }
    }
    return visibility.get(file)
  })
  db.exec('CREATE TEMP VIEW visible_sources AS SELECT * FROM sources WHERE source_visible(file)')
  return db
}

function git(workspace) {
  function run(...args) {
    return execFileSync('git', args, {
      cwd: workspace,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trimEnd()
  }
  try {
    const status = run('status', '--short', '--branch')
    let head = null
    try {
      head = run('rev-parse', 'HEAD')
    } catch {}
    return { head, status: status.slice(0, 4000) }
  } catch {
    return null
  }
}

const field = z.string().trim().min(1)
const id = field
const revision = z.number().int().nonnegative()
const actions = {
  sync: ['Index supported local client messages for this workspace', {}],
  list: [
    'List shared tasks and recently indexed native chats',
    {
      archived: z.boolean().default(false),
      title: z.string().optional(),
      project: z.string().optional(),
      provider: z.enum(clients).optional(),
      offset: z.number().int().nonnegative().default(0),
    },
  ],
  search: [
    'Search local messages by literal keyword, optionally within a task',
    {
      query: field,
      id: id.optional(),
      offset: z.number().int().nonnegative().default(0),
    },
  ],
  create: ['Create a shared task', { title: field.max(200) }],
  bind: ['Link an indexed native chat to a shared task', { id, native: field }],
  resume: [
    'Restore a task. lite: summary only. default: summary, Git and new messages since checkpoint, recent fallback without summary. full: newest history within budget. Shared output token cap.',
    {
      id: id.optional(),
      mode: z.enum(['lite','default','full']).default('default'),
      budget: z.number().int().min(256).optional(),
    },
  ],
  checkpoint: [
    'Save a complete handoff snapshot at the expected revision',
    {
      id,
      revision,
      agent: z.enum(clients),
      summary: field.max(16000),
    },
  ],
  archive: [
    'Archive or restore a task',
    { id, archived: z.boolean().default(true) },
  ],
}

async function execute(name, args, cached = false) {
  const requested=realpathSync(args.workspace)
  const project=projectFor(requested,dbFile)
  const db=open(project)
  try {
    if(name==='worktree'){
      const result=worktree(db,project,args,dbFile)
      if(args.op==='list')result.chats=chatList(db,{linkedOnly:true}).map(({native,session,workspace,title})=>({native,session,workspace,title}))
      return result
    }
    const paths=db.projectPaths=cached&&['list','chatSnapshot','search','preview','rename','archive','delete','create','unbind','bind'].includes(name)
      ?[project]:managedPaths(db,project)
    let workspace=requested
    let { id, native, revision } = args
    if (name === 'resume' && !id) {
      const active = db.prepare('SELECT id FROM sessions WHERE archived=0 LIMIT 2').all()
      if (active.length !== 1) throw Error('Specify a task ID using session_list')
      id = active[0].id
    }
    if (!cached && ['sync', 'list', 'search', 'bind'].includes(name)) {
      const result = await sync(db, workspace)
      if (name === 'sync') return result
    }
    if (name === 'preview') {
      const messages = db.prepare(`
        SELECT role,substr(body,1,4000) AS body,length(body)>4000 AS clipped,time
        FROM messages JOIN visible_sources USING(file) WHERE native=?
        ORDER BY modified DESC,file,seq DESC LIMIT 11 OFFSET ?
      `).all(native,args.offset)
      return { messages: messages.slice(0,10).reverse(), more: messages.length > 10 }
    }
    if(name==='importChat'){
      const hash=createHash('sha256').update(JSON.stringify([args.provider,args.title,args.body])).digest('hex')
      const file='paste:'+hash
      const native=args.provider+':paste-'+hash.slice(0,24)
      db.exec('BEGIN IMMEDIATE')
      try{
        db.prepare('INSERT OR IGNORE INTO sources VALUES(?,?,?,?)').run(file,native,hash,Date.now())
        db.prepare('INSERT OR IGNORE INTO chat_titles VALUES(?,?)').run(file,args.title)
        db.prepare('INSERT OR IGNORE INTO messages VALUES(?,?,?,?,?)').run(file,0,'user',args.body,Date.now())
        db.exec('COMMIT')
        return {native}
      }catch(error){db.exec('ROLLBACK');throw error}
    }
    if (name === 'create') {
      const task = { id: randomUUID(), title: args.title, revision: 0 }
      db.prepare('INSERT INTO sessions(id,title,updated) VALUES(?,?,?)').run(
        task.id,
        task.title,
        Date.now(),
      )
      return task
    }
    if (name === 'chatSnapshot') return {
      chats: chatList(db, { ...args, fallbackWorkspace: project }),
      context:args.task?contextStatus(db,args.task):null,
      linked: args.task ? chatList(db,{id:args.task}) : []
    }
    if (name === 'list')
      return {
        sessions: db
          .prepare(
            'SELECT * FROM sessions WHERE archived=? ORDER BY updated DESC LIMIT 40 OFFSET ?',
          )
          .all(Number(args.archived), args.offset),
        chats: chatList(db, { ...args, fallbackWorkspace: project }),
      }
    if (name === 'search')
      return db
        .prepare(
          `SELECT DISTINCT native,session,time,role,
      substr(body,max(1,instr(lower(body),lower(?))-80),320) AS excerpt
      FROM messages JOIN visible_sources USING(file) LEFT JOIN bindings USING(native)
      WHERE instr(lower(body),lower(?)) AND (? IS NULL OR session=?)
      ORDER BY coalesce(time,modified) DESC LIMIT 30 OFFSET ?`,
        )
        .all(args.query, args.query, id ?? null, id ?? null, args.offset)
    const task = db.prepare('SELECT * FROM sessions WHERE id=?').get(id)
    if (!task) throw Error('Unknown task in this workspace')
    const activePath=db.prepare('SELECT path FROM task_trees WHERE session=? AND active=1').get(id)?.path
    const targetNative=name==='resumePreview'?native:args.exclude
    const original=targetNative&&db.prepare('SELECT path FROM chat_paths JOIN visible_sources USING(file) WHERE native=? ORDER BY modified DESC LIMIT 1').get(targetNative)?.path
    if(original&&paths.includes(original))workspace=original
    else if(requested===project&&activePath&&paths.includes(activePath)&&cached)workspace=activePath
    if (name === 'delete') {
      db.exec('BEGIN IMMEDIATE')
      try {
        const current = db.prepare('SELECT title,revision,archived FROM sessions WHERE id=?').get(id)
        if (!current || current.title !== args.title || current.revision !== revision ||
            Boolean(current.archived) !== args.archived)
          throw Error('任务已变化，请刷新后重新确认删除')
        db.prepare('DELETE FROM bindings WHERE session=?').run(id)
        db.prepare('DELETE FROM points WHERE session=?').run(id)
        db.prepare('DELETE FROM sessions WHERE id=?').run(id)
        db.exec('COMMIT')
        return {id}
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    }
    if (name === 'rename') {
      const result = db.prepare('UPDATE sessions SET title=? WHERE id=? AND title=?')
        .run(args.title,id,args.previous)
      if (!result.changes) throw Error('任务名称已修改，请刷新后重试')
      return {id,title:args.title}
    }
    if (name === 'archive') {
      db.prepare('UPDATE sessions SET archived=? WHERE id=?').run(
        Number(args.archived),
        id,
      )
      return { id, archived: args.archived }
    }
    if (name === 'unbind') {
      db.exec('BEGIN IMMEDIATE')
      try {
        const removed = db.prepare('DELETE FROM bindings WHERE session=? AND native=?').run(id,native)
        if (!removed.changes) throw Error('关联已变化，请刷新后重试')
        db.prepare('INSERT OR IGNORE INTO manual_unlinks VALUES(?)').run(native)
        db.exec('COMMIT')
      } catch(error) {
        db.exec('ROLLBACK')
        throw error
      }
      return { id, native }
    }
    if (name === 'bind') {
      if (!db.prepare('SELECT 1 FROM visible_sources WHERE native=?').get(native))
        throw Error('Native chat not indexed')
      db.prepare('INSERT OR IGNORE INTO bindings VALUES(?,?)').run(native, id)
      if (
        db.prepare('SELECT session FROM bindings WHERE native=?').get(native)
          .session !== id
      )
        throw Error('Chat already linked to a different task')
      return { id, native }
    }
    if(name==='context'){
      if(['once','on'].includes(args.action)){
        if(!args.confirmed)throw Error('请先确认')
        for(const {native} of db.prepare('SELECT native FROM bindings WHERE session=?').all(id))
          if(/^(cursor|codex):(?!paste-)/.test(native))await sync(db,workspace,native)
      }
      return configureContext(db,args)
    }
    if(name==='codexTarget'||(name==='resumePreview'&&args.refresh))await sync(db,workspace,null,id)
    if(name==='checkpoint'||(name==='portable' && args.exclude && args.mode!=='lite')){
      for(const row of db.prepare('SELECT native FROM bindings WHERE session=?').all(id)){
        if(row.native!==args.exclude && /^(cursor|codex):(?!paste-)/.test(row.native))await sync(db,workspace,row.native)
      }
    }
    const state = args.mode === 'lite' ? null : git(workspace)
    if (name === 'checkpoint') {
      db.exec('BEGIN IMMEDIATE')
      try {
        const now = Date.now()
        const update = db.prepare(
          'UPDATE sessions SET revision=revision+1,updated=? WHERE id=? AND revision=? AND archived=0',
        )
        if (!update.run(now, id, revision).changes)
          throw Error('Stale revision or archived task. Resume before saving.')
        db.prepare('INSERT INTO points VALUES(?,?,?,?,?,?)').run(
          id,
          revision + 1,
          args.agent,
          args.summary,
          JSON.stringify(state),
          now,
        )
        db.prepare(`INSERT OR REPLACE INTO checkpoint_positions
          SELECT session,native,?,max(seq) FROM bindings JOIN visible_sources USING(native)
          JOIN messages USING(file) WHERE session=? GROUP BY native`).run(revision+1,id)
        db.exec('COMMIT')
        return { id, revision: revision + 1 }
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    }
    const point = db
      .prepare('SELECT * FROM points WHERE session=? AND revision=?')
      .get(id, task.revision)
    if (point) point.state = JSON.parse(point.state)
    // The local desktop editor needs lossless text to avoid saving a clipped draft.
    if (!cached || name==='portable'||name==='resumePreview') {
      const {restore,tokens}=await import('./resume.mjs')
      const cap=z.coerce.number().int().min(256).parse(process.env.HUB_TOKEN_BUDGET??4096)
      const limit=Math.min(cap,args.budget??cap)
      const preview=name==='resumePreview'
      const exclude=preview?native:args.exclude??''
      const filter=args.filter
      const peers=preview||filter?chatList(db,{id}):[]
      validateFilter(filter,exclude,peers.map(c=>c.native),args.mode)
      const selected=filter?JSON.stringify(filter.sources):null
      let history
      if(args.mode!=='lite'){
        if(!cached || (name==='portable'&&!exclude))await sync(db,workspace)
        // Timestamps are missing from many Cursor logs. Prefer a saved message offset.
        // For old checkpoints, only include the recent tail of an updated, undated log.
        const size=args.mode==='full'?Math.min(limit*4,16000):1200
        history=db.prepare(`
          WITH current AS (
            SELECT native,file,modified,row_number() OVER(
              PARTITION BY native ORDER BY modified DESC,file) AS rank
            FROM bindings JOIN visible_sources USING(native) WHERE session=? AND native<>?
          ), ranked AS (
            SELECT c.native,m.role,substr(m.body,1,?) AS body,length(m.body)>? AS clipped,
              m.time,c.modified,m.seq,p.position,row_number() OVER (
                PARTITION BY c.native ORDER BY m.seq DESC) AS n,
              1+count(*) FILTER (WHERE m.role='user') OVER (
                PARTITION BY c.native ORDER BY m.seq DESC ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS turnNumber
            FROM current c JOIN messages m USING(file)
            LEFT JOIN checkpoint_positions p ON p.session=? AND p.native=c.native AND p.revision=?
            WHERE c.rank=1 AND (? IS NULL OR c.native IN
              (SELECT json_extract(value,'$.native') FROM json_each(?)))
          )
          SELECT * FROM ranked WHERE (? IS NULL OR (CASE WHEN ? THEN turnNumber ELSE n END)<=(
            SELECT json_extract(value,'$.limit') FROM json_each(?) WHERE json_extract(value,'$.native')=ranked.native))
            AND (? OR CASE
            WHEN ? IS NULL THEN n<=2
            WHEN position IS NOT NULL THEN seq>position
            WHEN time IS NOT NULL THEN time>?
            ELSE modified>? AND n<=2 END)
          ORDER BY n,modified DESC,native
        `).iterate(id,exclude,size,size,id,task.revision,selected,selected,selected,Number(filter?.unit==='turns'),selected,Number(args.mode==='full'),
          point?.created??null,point?.created??0,point?.created??0)
      }
      const result=restore({workspace,task,point:filter&&!filter.summary?null:point,state,mode:args.mode,limit,history})
      if(!preview)return result
      if(!peers.some(c=>c.native===native))throw Error('目标已不可用，请刷新任务')
      return {payload:args.copy?result:undefined,tokens:tokens(result),limit,truncated:result.budget.truncated,summary:!!result.point?.summary,agent:result.point?.agent,
        members:peers.map(c=>c.native),
        sources:peers.filter(c=>c.native!==native&&(!filter||filter.sources.some(x=>x.native===c.native))).map(c=>({native:c.native,title:c.title,
          count:result.chats.find(item=>item.native===c.native)?.messages.length??0}))}
    }
    const chats = chatList(db, { id })
    const recent =
      db.prepare(`SELECT role,substr(body,1,1200) AS body,time FROM messages JOIN visible_sources USING(file)
      WHERE native=? ORDER BY modified DESC,seq DESC LIMIT 5`)
    return {
      workspace,
      activePath,
      project,
      task,
      point,
      state,
      context:contextStatus(db,id),
      chats: chats.map((c) => ({
        ...c,
        messages: recent.all(c.native).reverse(),
      })),
    }
  } finally {
    db.close()
  }
}

const [command, raw, ...rest] = process.argv.slice(2)
if (raw === '--cached') {
  const optional=z.string().max(4096).optional()
  actions.worktree=['Manage local checkouts',{op:field,path:optional,id:optional,branch:optional,head:optional,
    name:optional,message:optional,base:optional,to:optional,toHead:optional,toBranch:optional,
    file:optional,oldFile:optional,section:optional,commit:optional,
    title:z.string().max(200).optional(),confirmed:z.boolean().optional()}]
  const filter=z.object({unit:z.enum(['messages','turns']).optional(),summary:z.boolean(),sources:z.array(z.object({native:field,limit:z.number().int().min(1).max(100)}))}).optional()
  actions.context=['Configure local handoff',{id,filter,native:field.optional(),action:z.enum(['once','cancel','on','off','globalOn','globalOff']),
    confirmed:z.boolean().default(false),members:z.array(field).default([]),mode:z.enum(['lite','default','full']).default('default')}]
  actions.chatSnapshot = ['Visible project chats',{...actions.list[1],task:id.optional()}]
  actions.resumePreview=['Preview one-shot context',{...actions.resume[1],id,native:field,filter,refresh:z.boolean().default(true),copy:z.boolean().default(false)}]
  actions.codexTarget = ['Refresh Codex handoff',{id,mode:z.literal('lite').default('lite')}]
  actions.portable = ['Portable handoff',actions.resume[1]]
  actions.importChat = ['Import pasted conversation',{provider:z.enum(clients),title:field.max(200),body:field.max(250000)}]
  actions.delete = ['Delete shared task', {id,title:field,revision,archived:z.boolean()}]
  actions.rename = ['Rename task', {id,title:field.max(200),previous:field}]
  actions.preview = ['Preview chat', {native:field,offset:z.number().int().nonnegative().default(0)}]
  actions.unbind = ['Unlink chat', {id,native:field}]
}
function resumeFlags(argv) {
  const input = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--budget') input.budget = Number(argv[++i])
    else if (['--lite','--full','--default'].includes(arg) && !input.mode) input.mode = arg.slice(2)
    else if (!arg.startsWith('-') && !input.id) input.id = arg
    else throw Error('Usage: resume [id] [--lite|--default|--full] [--budget N]')
  }
  return input
}
if (command === 'projects' && raw === '-') {
  try {
    const { discoverProjects } = await import('./providers.mjs')
    console.log(JSON.stringify(discoverProjects()))
  } catch (error) {
    console.error(error.message)
    process.exitCode=1
  }
} else if (command === 'setup' && raw === '-') {
  try {
    const { setup } = await import('./setup.mjs')
    const input = JSON.parse((await import('node:fs')).readFileSync(0,'utf8'))
    const args = z.object({
      action:z.enum(['install','remove','status']),
      provider:z.enum(['cursor','codex','all']).default('all'),
    }).strict().parse(input)
    console.log(JSON.stringify(setup(args)))
  } catch (error) {
    console.error(error.message)
    process.exitCode=1
  }
} else if (command === 'prompt') {
  let output=raw==='cursor'?{continue:true}:{}
  try {
    const {target}=await import('./hooks.mjs')
    const event=JSON.parse((await import('node:fs')).readFileSync(0,'utf8'))
    const match=target(raw,event,true)
    if(match){
      const workspace=realpathSync(match.workspace)
      const project=projectFor(workspace,dbFile)
      if(statSync(dbFile(project),{throwIfNoEntry:false})?.isFile()){
        const db=open(project)
        try{
          const text=await promptContext(db,match.native,(id,mode,exclude,filter)=>
            execute('portable',{workspace,id,mode,exclude,filter},true))
          if(text)output=raw==='cursor'?{continue:true,additional_context:text}:
            {hookSpecificOutput:{hookEventName:'UserPromptSubmit',additionalContext:text}}
        }finally{db.close()}
      }
    }
  }catch(error){console.error('Hub context skipped:',error.code||error.name)}
  console.log(JSON.stringify(output))
} else if (command === 'hook') {
  try {
    const { target } = await import('./hooks.mjs')
    const input = JSON.parse((await import('node:fs')).readFileSync(0,'utf8'))
    const match = target(raw,input)
    if (match) {
      const workspace = realpathSync(match.workspace)
      const db = open(projectFor(workspace,dbFile))
      try { await sync(db, workspace, match.native) } finally { db.close() }
    }
  } catch (error) { console.error('Hub sync skipped:', error.code || error.name) }
  console.log('{}')
} else if (command === 'hooks' && raw === '-') {
  const { configure } = await import('./hooks.mjs')
  try {
    const { action, provider } = z.object({
      action: z.enum(['status', 'install', 'remove']),
      provider: z.enum(['cursor','codex','claude','qoder']),
    }).strict().parse(JSON.parse((await import('node:fs')).readFileSync(0, 'utf8')))
    if (action !== 'status') configure(action, provider)
    const status = configure('status', provider)
    if (action !== 'status' && status.installed !== (action === 'install'))
      throw Error('Hook configuration changed')
    console.log(JSON.stringify(status))
  } catch (error) {
    console.error('无法读取或更新 hooks.json，请检查 JSON 格式及文件权限。', error.code || '')
    process.exitCode = 1
  }
} else if (command === 'hooks') {
  const { configure } = await import('./hooks.mjs')
  const action = z.enum(['install','remove','status']).parse(raw)
  const providers = process.argv[4] ? [z.enum(['cursor','codex','claude','qoder']).parse(process.argv[4])] : ['cursor','codex']
  for (const provider of providers) console.log(configure(action,provider))
} else if (command === 'mcp') {
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js')
  const { StdioServerTransport } = await import(
    '@modelcontextprotocol/sdk/server/stdio.js'
  )
  const server = new McpServer({ name: 'ai-session-hub', version: '0.2.0' })
  for (const [name, [description, fields]] of Object.entries(actions)) {
    server.registerTool(
      'session_' + name,
      { description, inputSchema: { workspace: field, ...fields } },
      async (args) => {
        const result = await execute(name, args)
        return { content: [{ type: 'text', text: JSON.stringify(result) }] }
      },
    )
  }
  await server.connect(new StdioServerTransport())
} else if (!Object.hasOwn(actions, command)) {
  console.log(
    'node hub.mjs <action> \'{"workspace":"/absolute/path", ...}\'\nnode hub.mjs mcp',
  )
  for (const [name, [description, fields]] of Object.entries(actions))
    console.log(name, Object.keys(fields).join(' '), '-', description)
  if (command && command !== '--help') process.exitCode = 1
} else {
  try {
    const input =
      raw === '-' || raw === '--cached'
        ? (await import('node:fs')).readFileSync(0, 'utf8')
        : command === 'resume' && raw && !raw.trimStart().startsWith('{')
          ? JSON.stringify(resumeFlags([raw,...rest]))
          : raw || '{}'
    const args = z
      .object({ workspace: field, ...actions[command][1] })
      .strict()
      .parse({ workspace: process.cwd(), ...JSON.parse(input) })
    console.log(JSON.stringify(await execute(command, args, raw === '--cached'), null, command === 'resume' ? 0 : 2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
