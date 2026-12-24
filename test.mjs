import { tokens } from './resume.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  appendFileSync,
  rmSync,
  realpathSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

test('Cursor ↔ Codex handoff over stdio MCP', async (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'hub-')))
  const workspace = join(base, 'site')
  const other = join(base, 'site-test')
  const project = join(
    base,
    'projects',
    workspace.slice(1).replaceAll('/', '-'),
    'agent-transcripts',
  )
  const sessions = join(base, 'sessions')
  for (const dir of [workspace, other, project, sessions])
    mkdirSync(dir, { recursive: true })
  const cursor = join(project, 'a.jsonl')
  const line = (row) => JSON.stringify(row) + '\n'
  writeFileSync(
    cursor,
    line({
      role: 'user',
      message: { content: [{ text: '<user_query>修复首屏</user_query>' }] },
    }),
  )
  const meta = (cwd) =>
    line({ type: 'session_meta', payload: { cwd, id: 'b' } })
  const reply = (text) =>
    line({
      type: 'event_msg',
      payload: {
        type: 'item_completed',
        item: {
          type: 'AgentMessage',
          phase: 'final_answer',
          content: [{ text }],
        },
      },
    })
  writeFileSync(
    join(sessions, 'b.jsonl'),
    meta(workspace) +
      reply('已修复') +
      line({ type: 'turn_context', payload: { cwd: other } }) +
      reply('无关内容'),
  )
  writeFileSync(
    join(sessions, 'other.jsonl'),
    meta(other) + reply('另一个项目'),
  )
  const client = new Client({ name: 'test', version: '1' })
  t.after(async () => {
    await client.close()
    rmSync(base, { recursive: true, force: true })
  })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL('./hub.mjs', import.meta.url)), 'mcp'],
      env: {
        HUB_HOME: join(base, 'data'),
        CODEX_HOME: base,
        HUB_CURSOR_ROOT: join(base, 'projects'),
      },
    }),
  )
  const call = async (name, args = {}) => {
    const result = await client.callTool({
      name: 'session_' + name,
      arguments: { workspace, ...args },
    })
    if (result.isError) throw Error(result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
  assert.equal((await client.listTools()).tools.length, 8)
  assert.equal((await call('sync')).changed, 2)
  assert.equal((await call('sync')).changed, 0)
  const { id } = await call('create', { title: '首页' })
  for (const native of ['cursor:a', 'codex:b'])
    await call('bind', { id, native })
  assert.equal((await call('resume')).chats.length,2)
  assert.deepEqual((await call('resume',{mode:'lite'})).chats,[])
  assert.equal((await call('search', { id, query: '修复' })).length, 2)
  assert.equal((await call('search', { query: '无关' })).length, 0)
  await call('checkpoint', {
    id,
    agent: 'cursor',
    revision: 0,
    summary: '等待测试',
  })
  appendFileSync(
    cursor,
    line({ role: 'assistant', message: { content: '首屏回归' } }),
  )
  const basic = await call('resume')
  assert.equal(basic.task.id,id)
  assert.deepEqual(basic.chats.map(c=>c.messages.map(m=>m.body)),[['首屏回归']])
  assert.equal(basic.mode,'default')
  const lite = await call('resume',{id,mode:'lite'})
  assert.equal(lite.state,undefined)
  assert.equal(lite.point.summary,'等待测试')
  assert.deepEqual(lite.chats,[])
  const resumed = await call('resume', { id, mode:'full' })
  assert.equal(resumed.point.summary, '等待测试')
  assert.equal(
    resumed.chats.find((c) => c.native === 'cursor:a').messages.at(-1).body,
    '首屏回归',
  )
  await assert.rejects(
    call('checkpoint', { id, agent: 'codex', revision: 0, summary: '过期' }),
    /Stale/,
  )
  await call('checkpoint', {
    id,
    agent: 'codex',
    revision: 1,
    summary: '验证完成',
  })
  assert.equal((await call('resume', { id })).point.summary, '验证完成')
  await assert.rejects(call('resume', { workspace: other, id }), /Unknown task/)
  for (let i=0;i<14;i++) appendFileSync(cursor,line({role:'user',message:{content:String(i)}}))
  const full = await call('resume',{mode:'full'})
  assert.deepEqual(full.chats.find(c=>c.native==='cursor:a').messages.slice(-14).map(m=>m.body),
    Array.from({length:14},(_,i)=>String(i)))
  const limited = await call('resume',{mode:'full',budget:256})
  assert.ok(tokens(limited)<=256)
  assert.equal(limited.budget.truncated,true)
  const summary='中文😀<|endoftext|>\n'.repeat(600)
  await call('checkpoint',{id,agent:'cursor',revision:2,summary})
  for(const mode of ['lite','default','full']){
    const small=await call('resume',{mode,budget:256})
    assert.ok(tokens(small)<=256)
    assert.ok(small.point.summary.endsWith('…'))
    assert.ok(small.point.summary.isWellFormed())
    assert.equal(small.budget.truncated,true)
  }
  const cli=fileURLToPath(new URL('./hub.mjs',import.meta.url))
  const draft=execFileSync(process.execPath,[cli,'resume','--cached'],{
    input:JSON.stringify({workspace,id}),env:{...process.env,HUB_HOME:join(base,'data'),HUB_CURSOR_ROOT:join(base,'cursor')},encoding:'utf8'})
  assert.equal(JSON.parse(draft).point.summary,summary.trim())
  assert.equal(JSON.parse(draft).chats.find(c=>c.native==='cursor:a').messages.length,5)
  const out=execFileSync(process.execPath,[cli,'resume','--lite',id,'--budget','1000'],{
    cwd:workspace,env:{...process.env,HUB_HOME:join(base,'data'),HUB_TOKEN_BUDGET:'300'},encoding:'utf8'})
  assert.equal(JSON.parse(out).budget.limit,300)
  assert.ok(tokens(JSON.parse(out))<=300)
  assert.equal((await call('resume',{budget:99999})).budget.limit,4096)
  await call('create',{title:'另一个任务'})
  await assert.rejects(call('resume'),/Specify a task ID/)
  await call('archive', { id })
  assert.equal((await call('list')).sessions.length, 1)
  assert.equal((await call('list', { archived: true })).sessions.length, 1)
})

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

test('Stop hooks index only the matching chat and preserve manual checkpoints', t => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "hub's-test-")))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const workspace = join(home, 'site')
  const codex = join(home, '.codex')
  const cursor = join(home, '.cursor')
  const project = join(cursor, 'projects', workspace.slice(1).replaceAll('/', '-'), 'agent-transcripts')
  for (const dir of [workspace, project, join(codex, 'sessions')])
    mkdirSync(dir, { recursive:true })
  const env = {...process.env, HOME:home, CODEX_HOME:codex, HUB_HOME:join(home,'db'),
    HUB_CURSOR_ROOT:join(cursor,'projects'), NODE_NO_WARNINGS:'1'}
  const cli = fileURLToPath(new URL('./hub.mjs', import.meta.url))
  const run = (action, arg, input) => execFileSync(process.execPath,[cli,action,arg],
    {env,encoding:'utf8',input:JSON.stringify(input)})
  const cached = (action,args={}) => JSON.parse(run(action,'--cached',{workspace,...args}))
  const config = join(codex,'hooks.json')
  const read = file => JSON.parse(readFileSync(file,'utf8'))
  const original = {hooks:{Stop:[{hooks:[{type:'command',command:'echo existing'}]}]}}
  writeFileSync(config,JSON.stringify(original))
  run('hooks','install')
  run('hooks','install')
  const groups = read(config).hooks.Stop
  assert.equal(groups.length,2)
  const stops = read(join(cursor,'hooks.json')).hooks.stop
  assert.equal(stops.length,1)
  const chat = join(project,'a.jsonl')
  const row = JSON.stringify({role:'user',message:{content:'测试'}})+'\n'
  writeFileSync(chat,row)
  writeFileSync(join(project,'unrelated.jsonl'),row)
  writeFileSync(join(codex,'sessions','rollout-2026-b.jsonl'),[
    {type:'session_meta',payload:{id:'b',cwd:workspace}},
    {type:'event_msg',payload:{type:'agent_message',message:'回答'}},
  ].map(x=>JSON.stringify(x)).join('\n'))
  const fire = (command,event) => assert.equal(execFileSync('/bin/sh',['-c',command],
    {env,input:JSON.stringify(event),encoding:'utf8'}).trim(),'{}')
  const event = {workspace_roots:[workspace],conversation_id:'a',hook_event_name:'stop'}
  fire(stops[0].command,{...event,workspace_roots:[workspace,home]})
  assert.equal(cached('list').chats.length,0)
  fire(stops[0].command,event)
  assert.deepEqual(cached('list').chats.map(c=>c.native),['cursor:a'])
  const {id}=cached('create',{title:'任务'})
  cached('bind',{id,native:'cursor:a'})
  cached('checkpoint',{id,revision:0,agent:'cursor',summary:'手动'})
  appendFileSync(chat,row.replace('测试','第二轮'))
  fire(stops[0].command,event)
  fire(groups[1].hooks[0].command,{cwd:workspace,session_id:'b',hook_event_name:'Stop'})
  assert.equal(cached('list').chats.length,2)
  assert.equal(cached('search',{query:'回答'})[0].native,'codex:b')
  const result=cached('resume',{id})
  assert.equal(result.point.summary,'手动')
  assert.equal(result.chats[0].messages.at(-1).body,'第二轮')
  run('hooks','remove')
  assert.deepEqual(read(config),original)
  assert.deepEqual(read(join(cursor,'hooks.json')).hooks.stop,[])
})

test('desktop orders native activity before pagination and displays both client titles', t => {
  const base = realpathSync(mkdtempSync(join(tmpdir(),'hub-chats-')))
  t.after(()=>rmSync(base,{recursive:true,force:true}))
  const env = {...process.env,HUB_HOME:base,CODEX_HOME:base,HUB_CURSOR_DB:join(base,'cursor.db')}
  const run = (name,args={})=>JSON.parse(execFileSync(process.execPath,
    [fileURLToPath(new URL('./hub.mjs',import.meta.url)),name,'--cached'],
    {env,input:JSON.stringify({workspace:base,...args}),encoding:'utf8'}))
  const {id}=run('create',{title:'关联测试'})
  const db=new DatabaseSync(join(base,createHash('sha256').update(base).digest('hex')+'.db'))
  for(let i=0;i<42;i++){
    const native=i===0?'cursor:a':'codex:'+i
    db.prepare('INSERT INTO sources VALUES(?,?,?,?)').run(native,native,'',i)
    db.prepare('INSERT INTO bindings VALUES(?,?)').run(native,id)
    db.prepare('INSERT INTO messages VALUES(?,?,?,?,?)').run(native,1,'user','预览',null)
  }
  db.close()
  const cursor=new DatabaseSync(env.HUB_CURSOR_DB)
  cursor.exec(`CREATE TABLE composerHeaders(composerId,value,lastUpdatedAt);
    INSERT INTO composerHeaders VALUES('a','{"name":"最新聊天"}',100)`)
  cursor.close()
  writeFileSync(join(base,'session_index.jsonl'),JSON.stringify({id:'41',thread_name:'原生标题'}))
  assert.deepEqual(run('list',{title:'最新',provider:'cursor'}).chats.map(c=>c.native),['cursor:a'])
  assert.equal(run('list',{title:'最新',provider:'codex'}).chats.length,0)
  assert.equal(run('list',{title:'预览',provider:'codex'}).chats.length,40)
  const page=run('list').chats
  assert.equal(page.length,40)
  assert.deepEqual(page.slice(0,3).map(r=>r.title),['最新聊天','原生标题','预览'])
  const all=run('resume',{id}).chats
  assert.deepEqual(all.map(r=>r.native),[...page,...run('list',{offset:40}).chats].map(r=>r.native))
  assert.equal(all.length,42)
  const native='cursor:a'
  run('unbind',{id,native})
  assert.equal(run('resume',{id}).chats.length,41)
  assert.equal(run('preview',{native}).messages[0].body,'预览')
  run('bind',{id,native})
  assert.equal(run('resume',{id}).chats.length,42)
  run('checkpoint',{id,revision:0,agent:'cursor',summary:'交接'})
  const deletion={id,title:'关联测试',archived:false,revision:1}
  assert.throws(()=>run('delete',{...deletion,revision:0}))
  assert.equal(run('resume',{id}).chats.length,42)
  run('delete',deletion)
  assert.equal(run('list').sessions.length,0)
  assert.ok(run('list').chats.every(chat=>!chat.session))
  assert.equal(run('preview',{native}).messages[0].body,'预览')
})

import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'

test('setup preserves unrelated config, supports selective removal and rejects modified skills',t=>{
  const home=realpathSync(mkdtempSync(join(tmpdir(),'hub setup-')))
  t.after(()=>rmSync(home,{force:true,recursive:true}))
  const cursor=join(home,'.cursor'),codex=join(home,'.codex')
  for(const dir of [cursor,codex])mkdirSync(dir)
  const env={...process.env,HOME:home,CODEX_HOME:codex}
  const cli=fileURLToPath(new URL('./hub.mjs',import.meta.url))
  const setup=(action,provider='all')=>JSON.parse(execFileSync(process.execPath,['--no-warnings',cli,'setup','-'],
    {input:JSON.stringify({action,provider}),env,stdio:'pipe'})).clients
  const toml=join(codex,'config.toml'),json=join(cursor,'mcp.json')
  const original='# user settings\n[mcp_servers.other]\ncommand = "keep"\n'
  writeFileSync(toml,original)
  const other={mcpServers:{other:{command:'keep'}}}
  writeFileSync(json,JSON.stringify(other))
  assert.ok(setup('install').codex.skill)
  assert.ok(setup('install').cursor.hook)
  assert.equal(readFileSync(toml,'utf8').split('[mcp_servers.ai-session-hub]').length,2)
  const result=setup('remove','cursor')
  assert.equal(result.cursor.mcp,false)
  assert.equal(result.codex.mcp,true)
  assert.deepEqual(JSON.parse(readFileSync(json)),other)
  setup('remove')
  assert.ok(readFileSync(toml,'utf8').startsWith(original))
  const skill=join(home,'.agents/skills/session/SKILL.md')
  setup('install','codex')
  appendFileSync(skill,'local edits')
  assert.throws(()=>setup('install'))
  assert.equal(setup('status').cursor.skill,false)
  assert.throws(()=>setup('remove'))
  assert.ok(readFileSync(skill,'utf8').endsWith('local edits'))
  assert.match(setup('status').codex.error,/^Skill 文件/)
  const template=readFileSync('integrations/codex/session/SKILL.md','utf8')
  writeFileSync(skill,template.replace('/absolute/path/to/ai-session-hub','/opt/tools/ai-session-hub'))
  assert.ok(setup('install').codex.skill)
  assert.ok(readFileSync(skill,'utf8').includes('<!-- AI Session Hub '))
  setup('remove')
  writeFileSync(skill,template.replace('/absolute/path/to/ai-session-hub/hub.mjs','/tmp/other.mjs'))
  assert.throws(()=>setup('install'))
})

test('Cursor bridge validates project and routes only UUIDs to local chat',async()=>{
  const {runInNewContext}=await import('node:vm')
  let handler
  const calls=[]
  const api={
    workspace:{workspaceFolders:[{uri:{scheme:'file',fsPath:process.cwd()}}]},
    window:{registerUriHandler:h=>handler=h,showWarningMessage(){},showErrorMessage(){}},
    commands:{getCommands:async()=>['composer.openComposer'],executeCommand:(...args)=>calls.push(args)}
  }
  const module={}
  runInNewContext(readFileSync('desktop/bridge/extension/index.js','utf8'),{
    exports:module,require:key=>key==='vscode'?api:{realpathSync},Buffer,URLSearchParams
  })
  module.activate({subscriptions:[]})
  const id='00000000-0000-4000-8000-000000000001'
  const request=(uuid,path)=>handler.handleUri({path:'/open',query:'id='+uuid+'&root='+Buffer.from(path).toString('base64url')})
  await request(id,'/')
  await request('invalid',process.cwd())
  await request(id,process.cwd())
  assert.deepEqual(calls,[['composer.openComposer',id]])
  api.Uri={parse:value=>new URL(value)}
  api.commands.executeCommand=(...args)=>{
    calls.push(args)
    if(args[0]==='icube.common.getUserInfo')return {userId:'123'}
  }
  const trae=(key,root=process.cwd())=>handler.handleUri({scheme:'trae-cn',path:'/trae',
    query:new URLSearchParams({id:key,root:Buffer.from(root).toString('base64url'),
      draft:Buffer.from('预填 + &').toString('base64url')}).toString()})
  await trae('new','/')
  assert.equal(calls.length,1)
  await trae('new')
  assert.equal(calls.at(-1)[0],'workbench.action.chat.icube.open')
  assert.deepEqual({...calls.at(-1)[1]},{keepOpen:true,query:'预填 + &',addToChat:true,newChat:true})
  await trae(id)
  assert.equal(calls.at(-1)[0],'workbench.action.openStatisticSessionLink')
  assert.equal(calls.at(-1)[1].searchParams.get('session_id'),id)
})

import {zstdCompressSync} from 'node:zlib'
test('multi-client project sync, stop hooks, import and portable handoff',t=>{
  const home=realpathSync(mkdtempSync(join(tmpdir(),'hub-clients-')))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const workspace=join(home,'site')
  mkdirSync(workspace)
  const env={...process.env,HOME:home,HUB_HOME:join(home,'db'),CODEX_HOME:join(home,'.codex'),
    CLAUDE_CONFIG_DIR:join(home,'.claude'),HUB_CURSOR_ROOT:join(home,'cursor')}
  const cli=fileURLToPath(new URL('./hub.mjs',import.meta.url))
  const invoke=(args,input={})=>execFileSync(process.execPath,['--no-warnings',cli,...args],{env,input:JSON.stringify(input),encoding:'utf8'})
  const call=(action,args={})=>JSON.parse(invoke([action,'--cached'],{workspace,...args}))
  const write=(folder,name,rows)=>{
    mkdirSync(folder,{recursive:true})
    const file=join(folder,name)
    writeFileSync(file,rows.map(x=>JSON.stringify(x)).join('\n')+'\n')
    return file
  }
  for(const p of ['claude','qoder']){
    const dir=join(home,'.'+p,'projects',p==='claude'?workspace.replace(/[^a-zA-Z0-9]/g,'-'):'project/transcript')
    const rows=[
      {type:'session_meta',sessionId:p,cwd:workspace},
      {type:'user',sessionId:p,cwd:workspace,message:{content:'共享需求'}},
      {type:'assistant',sessionId:p,cwd:workspace,message:{content:[{type:'thinking',text:'hidden'},{type:'text',text:'已处理'}]}},
      {type:'user',sessionId:p,cwd:workspace,message:{content:[{type:'tool_result',content:'hidden'}]}}
    ]
    const file=write(dir,p+'.jsonl',rows)
    write(dir,'wrong.jsonl',[{...rows[1],sessionId:'wrong',cwd:home}])
    invoke(['hooks','install',p])
    const settings=JSON.parse(readFileSync(join(home,'.'+p,'settings.json')))
    execFileSync('/bin/sh',['-c',settings.hooks.Stop[0].hooks[0].command],{env,input:JSON.stringify({
      hook_event_name:'Stop',session_id:p,cwd:workspace,transcript_path:file})})
    assert.equal(call('list',{provider:p}).chats.length,1)
    invoke(['hooks','remove',p])
  }
  const hash=createHash('sha256').update(workspace).digest('hex').slice(0,20)
  write(join(home,'.trae-cn/memory/projects/site--p2-'+hash,'20260101'),'session_memory_ab.jsonl',
    [{intent:'共享需求',outcome:'通过'}])
  const dsh=join(home,'.dsh/sessions','--'+workspace.slice(1).replaceAll('/','-')+'--','session-x')
  mkdirSync(dsh,{recursive:true})
  const rows=[{type:'session',id:'x',cwd:workspace},{type:'session/title',data:{title:'本地历史'}},
    {type:'user/message',data:{content:'共享需求'}},
    {type:'assistant/message',data:{message:{content:[{type:'reasoning',text:'hidden'},{type:'text',text:'完成'}]}}}]
  writeFileSync(join(dsh,'session.v4.jsonl.zstd'),Buffer.concat(rows.map(r=>zstdCompressSync(JSON.stringify(r)+'\n'))))
  assert.equal(JSON.parse(invoke(['sync','-'],{workspace})).changed,2)
  assert.equal(call('list',{provider:'deepseek'}).chats[0].title,'本地历史')
  assert.equal(call('search',{query:'hidden'}).length,0)
  const paste={provider:'other',title:'其它客户端',body:'共享需求'}
  assert.deepEqual(call('importChat',paste),call('importChat',paste))
  const {id}=call('create',{title:'交接'})
  for(const {native} of call('list').chats)call('bind',{id,native})
  call('checkpoint',{id,revision:0,agent:'claude',summary:'摘要'})
  const result=call('portable',{id,mode:'full'})
  assert.equal(result.chats.length,5)
  assert.equal(result.point.agent,'claude')
  assert.equal(call('search',{query:'共享需求',id}).length,5)
  rmSync(join(dsh,'session.v4.jsonl.zstd'))
  assert.equal(call('portable',{id,mode:'full'}).chats.length,4)
  assert.equal(call('search',{query:'共享需求',id}).length,4)
  assert.equal(call('list',{provider:'other'}).chats.length,1)
})

test('Codex resume opens the linked thread and respects manual unlink',t=>{
  const workspace=realpathSync(mkdtempSync(join(tmpdir(),'codex-link-')))
  t.after(()=>rmSync(workspace,{recursive:true,force:true}))
  const env={...process.env,HUB_HOME:workspace,CODEX_HOME:workspace,HUB_CURSOR_ROOT:workspace}
  const run=(action,args={})=>JSON.parse(execFileSync(process.execPath,['--no-warnings','hub.mjs',action,'--cached'],
    {env,input:JSON.stringify({workspace,...args})}))
  const {id}=run('create',{title:'任务'})
  const native='codex:00000000-0000-4000-8000-000000000002'
  mkdirSync(join(workspace,'sessions'))
  const file=join(workspace,'sessions','test.jsonl')
  const msg=message=>JSON.stringify({type:'event_msg',payload:{type:'user_message',message}})+'\n'
  writeFileSync(file,JSON.stringify({type:'session_meta',payload:{id:native.slice(6),cwd:workspace}})+'\n'+msg('任务主题：「任务」\n$session resume '+id+' --lite'))
  assert.equal(run('codexTarget',{id}).chats[0].native,native)
  run('unbind',{id,native})
  appendFileSync(file,msg('test'))
  assert.equal(run('codexTarget',{id}).chats.length,0)
  run('bind',{id,native})
  assert.equal(run('codexTarget',{id}).chats.length,1)
  const saved=JSON.stringify({type:'session_meta',payload:{id:native.slice(6),cwd:workspace}})+'\n'+msg('restored')
  rmSync(file)
  assert.deepEqual(run('chatSnapshot',{task:id}),{chats:[],linked:[],context:{global:false,once:[],routes:[],receipts:[]}})
  assert.deepEqual(run('preview',{native}).messages,[])
  assert.deepEqual(run('search',{query:'resume'}),[])
  assert.deepEqual(run('resume',{id}).chats,[])
  assert.deepEqual(run('codexTarget',{id}).chats,[])
  writeFileSync(file,saved)
  assert.equal(run('codexTarget',{id}).chats[0].preview,'restored')
})

test('one-shot resume and opt-in Cursor/Codex context delivery',t=>{
  const home=realpathSync(mkdtempSync(join(tmpdir(),'hub-context-')))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const workspace=join(home,'project'),codex=join(home,'.codex'),cursor=join(home,'.cursor')
  const project=join(cursor,'projects',workspace.slice(1).replaceAll('/','-'),'agent-transcripts')
  for(const dir of [workspace,project,join(codex,'sessions')])mkdirSync(dir,{recursive:true})
  const env={...process.env,HOME:home,CODEX_HOME:codex,HUB_HOME:join(home,'hub'),
    HUB_CURSOR_ROOT:join(cursor,'projects'),HUB_TOKEN_BUDGET:'512',NODE_NO_WARNINGS:'1'}
  const cli=process.env.TEST_HUB_CLI||'hub.mjs'
  const call=(name,args={},arg='--cached')=>JSON.parse(execFileSync(process.execPath,[cli,name,arg],
    {env,input:JSON.stringify(name==='hooks'?args:{workspace,...args}),stdio:'pipe'}))
  const a=join(project,'a.jsonl'),b=join(codex,'sessions','rollout-test-b.jsonl')
  const line=r=>JSON.stringify(r)+'\n'
  const ask=text=>line({role:'user',message:{content:text}})
  const reply=text=>line({type:'event_msg',payload:{type:'agent_message',message:text}})
  writeFileSync(a,ask('cursor original'))
  writeFileSync(b,line({type:'session_meta',payload:{cwd:workspace,id:'b'}})+reply('codex original'))
  call('sync',{},'-')
  const {id}=call('create',{title:'demo'})
  const members=['cursor:a','codex:b']
  for(const native of members)call('bind',{id,native})
  const config=(action,extra={})=>call('context',{id,members,action,native:'cursor:a',confirmed:true,...extra})
  const event={workspace_roots:[workspace],conversation_id:'a',hook_event_name:'beforeSubmitPrompt'}
  const other={cwd:workspace,session_id:'b',hook_event_name:'UserPromptSubmit'}
  const prompt=()=>call('prompt',event,'cursor').additional_context
  assert.equal(prompt(),undefined)
  assert.throws(()=>config('on',{confirmed:false}))
  assert.throws(()=>config('on',{members:['cursor:a']}))
  config('once',{mode:'full'})
  assert.equal(call('prompt',{...event,conversation_id:'x'},'cursor').additional_context,undefined)
  assert.deepEqual(call('prompt',other,'codex'),{})
  const result=prompt()
  assert.match(result,/codex original/)
  assert.doesNotMatch(result,/cursor original/)
  assert.equal(prompt(),undefined)
  config('once')
  config('cancel')
  assert.equal(prompt(),undefined)
  assert.equal(config('on').routes.length,2)
  const hooks=root=>JSON.parse(readFileSync(join(root,'hooks.json'))).hooks
  const fire=(command,data)=>JSON.parse(execFileSync('/bin/sh',['-c',command],{input:JSON.stringify(data),env}))
  assert.equal(prompt(),undefined)
  appendFileSync(b,reply('codex delta'))
  fire(hooks(codex).Stop[0].hooks[0].command,{...other,hook_event_name:'Stop'})
  const delta=fire(hooks(cursor).beforeSubmitPrompt[0].command,event).additional_context
  assert.match(delta,/codex delta/)
  assert.doesNotMatch(delta,/original/)
  assert.equal(prompt(),undefined)
  appendFileSync(a,ask('cursor delta'+ '内容'.repeat(4000)))
  fire(hooks(cursor).stop[0].command,{...event,hook_event_name:'stop'})
  const data=fire(hooks(codex).UserPromptSubmit[0].hooks[0].command,other).hookSpecificOutput
  assert.equal(data.hookEventName,'UserPromptSubmit')
  assert.match(data.additionalContext,/cursor delta/)
  assert.ok(tokens(data.additionalContext)<=512)
  assert.deepEqual(call('prompt',other,'codex'),{})
  config('off')
  appendFileSync(b,reply('disabled'))
  call('sync',{},'-')
  assert.equal(prompt(),undefined)
  config('on')
  assert.equal(prompt(),undefined)
  assert.equal(config('globalOff').global,false)
  assert.throws(()=>config('globalOn',{confirmed:false}))
  assert.equal(config('globalOn').routes.length,0)
  config('on')
  call('unbind',{id,native:'codex:b'})
  assert.deepEqual(call('resume',{id}).context.routes,[])
  call('hooks',{action:'remove',provider:'cursor'},'-')
  assert.equal(hooks(cursor).beforeSubmitPrompt,undefined)
})

test('discoverProjects merges Codex and Cursor local workspaces',async t=>{
  const {discoverProjects}=await import('./providers.mjs')
  const home=realpathSync(mkdtempSync(join(tmpdir(),'hub-projects-')))
  t.after(()=>rmSync(home,{force:true,recursive:true}))
  const repoA=join(home,'repos','my-app')
  const repoB=join(home,'repos','other-repo')
  mkdirSync(repoA,{recursive:true})
  mkdirSync(repoB,{recursive:true})
  mkdirSync(join(home,'.codex'),{recursive:true})
  writeFileSync(join(home,'.codex','config.toml'),`[projects.${JSON.stringify(repoA)}]\ntrust_level = "trusted"\n[projects."/nonexistent/path"]\ntrust_level = "trusted"\n`)
  const cursorProjects=join(home,'.cursor','projects')
  mkdirSync(join(cursorProjects,repoA.slice(1).replace(/[^a-zA-Z0-9]/g,'-')),{recursive:true})
  mkdirSync(join(cursorProjects,repoB.slice(1).replace(/[^a-zA-Z0-9]/g,'-')),{recursive:true})
  const prevCodex=process.env.CODEX_HOME,prevCursor=process.env.HUB_CURSOR_ROOT
  process.env.CODEX_HOME=join(home,'.codex')
  process.env.HUB_CURSOR_ROOT=cursorProjects
  try{
    const found=discoverProjects(home)
    assert.deepEqual(found.map(p=>p.path),[repoA,repoB])
    assert.deepEqual(found[0].sources,['codex','cursor'])
    assert.deepEqual(found[1].sources,['cursor'])
  }finally{
    if(prevCodex===undefined)delete process.env.CODEX_HOME; else process.env.CODEX_HOME=prevCodex
    if(prevCursor===undefined)delete process.env.HUB_CURSOR_ROOT; else process.env.HUB_CURSOR_ROOT=prevCursor
  }
})

test('Cursor and Codex auto-link first-turn commands, refresh preview and report one-shot delivery',t=>{
  const base=realpathSync(mkdtempSync(join(tmpdir(),'hub-both-')))
  t.after(()=>rmSync(base,{recursive:true,force:true}))
  const workspace=join(base,'demo')
  const env={...process.env,HOME:base,HUB_HOME:join(base,'db'),CODEX_HOME:join(base,'.codex'),HUB_CURSOR_ROOT:join(base,'projects')}
  const folder=join(env.HUB_CURSOR_ROOT,workspace.slice(1).replaceAll('/','-'),'agent-transcripts')
  for(const dir of [folder,workspace,join(env.CODEX_HOME,'sessions')])mkdirSync(dir,{recursive:true})
  const run=(action,args={},arg='--cached')=>JSON.parse(execFileSync(process.execPath,['--no-warnings',process.env.TEST_HUB_CLI||'hub.mjs',action,arg],{env,input:JSON.stringify({workspace,...args})}))
  const {id}=run('create',{title:'demo'})
  const a=join(folder,'one.jsonl'),b=join(env.CODEX_HOME,'sessions','rollout-two.jsonl')
  const line=row=>JSON.stringify(row)+'\n'
  const cursor=content=>line({role:'user',message:{content}})
  const codex=message=>line({type:'event_msg',payload:{type:'user_message',message}})
  writeFileSync(a,cursor('/session resume '+id+' --default\n任务主题：「demo」'))
  writeFileSync(join(folder,'invalid.jsonl'),cursor('example')+cursor('/session resume '+id))
  writeFileSync(b,line({type:'session_meta',payload:{cwd:workspace,id:'two'}})+codex('$session resume '+id))
  const members=['cursor:one','codex:two']
  assert.deepEqual(run('codexTarget',{id}).chats.map(c=>c.native).sort(),[...members].sort())
  run('checkpoint',{id,revision:0,agent:'cursor',summary:'saved'})
  const preview=native=>run('resumePreview',{id,native,mode:'default'})
  assert.equal(preview(members[0]).sources[0].count,0)
  appendFileSync(a,cursor('cursor newest'))
  appendFileSync(b,codex('codex newest'))
  for(const native of members){
    const [provider,sid]=native.split(':')
    const data=preview(native)
    assert.equal(data.sources[0].count,1)
    assert.ok(data.tokens>0&&data.tokens<=data.limit)
    run('context',{id,native,members,action:'once',mode:'default',confirmed:true})
    const event=provider==='cursor'?{workspace_roots:[workspace],conversation_id:sid,hook_event_name:'beforeSubmitPrompt'}:{cwd:workspace,session_id:sid,hook_event_name:'UserPromptSubmit'}
    const result=run('prompt',event,provider)
    const content=result.additional_context||result.hookSpecificOutput.additionalContext
    const parsed=JSON.parse(content.split('\n')[1])
    assert.equal(parsed.chats.length,1)
    assert.equal(parsed.chats[0].messages[0].body,provider==='cursor'?'codex newest':'cursor newest')
    assert.equal(run('resume',{id}).context.receipts.find(r=>r.target===native).status,'provided')
  }
  const extra=run('importChat',{provider:'claude',title:'other',body:'excluded'})
  run('bind',{id,native:extra.native})
  appendFileSync(a,cursor('last'))
  const args={id,native:members[1],mode:'full',filter:{summary:false,sources:[{native:members[0],limit:1}]}}
  const data=run('resumePreview',{...args,copy:true})
  assert.deepEqual(data.sources.map(c=>[c.native,c.count]),[[members[0],1]])
  assert.equal(data.summary,false)
  assert.equal(data.payload.chats[0].messages[0].body,'last')
  const both=run('resumePreview',{...args,filter:{summary:false,sources:[{native:members[0],limit:2},{native:extra.native,limit:1}]}})
  assert.deepEqual(both.sources.map(c=>c.count).sort(),[1,2])
  run('context',{...args,members:data.members,action:'once',confirmed:true})
  const delivered=run('prompt',{cwd:workspace,session_id:'two',hook_event_name:'UserPromptSubmit'},'codex')
  assert.deepEqual(JSON.parse(delivered.hookSpecificOutput.additionalContext.split('\n')[1]).chats,data.payload.chats)
  appendFileSync(a,line({role:'assistant',message:{content:'reply'}})+line({role:'assistant',message:{content:'follow-up'}}))
  const turns={...args,filter:{...args.filter,unit:'turns'}}
  const round=run('resumePreview',{...turns,copy:true})
  assert.deepEqual(round.payload.chats[0].messages.map(m=>m.body),['last','reply','follow-up'])
  run('context',{...turns,members:round.members,action:'once',confirmed:true})
  const next=run('prompt',{cwd:workspace,session_id:'two',hook_event_name:'UserPromptSubmit'},'codex')
  assert.deepEqual(JSON.parse(next.hookSpecificOutput.additionalContext.split('\n')[1]).chats,round.payload.chats)
  run('unbind',{id,native:extra.native})
  run('unbind',{id,native:members[0]})
  appendFileSync(a,cursor('opted out'))
  assert.equal(run('codexTarget',{id}).chats.length,1)
})

test('Worktree lifecycle shares tasks and filtered chats and protects local changes',t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'hub-worktrees-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const main=join(root,'test repo')
  mkdirSync(main)
  const env={...process.env,HOME:root,HUB_HOME:join(root,'hub'),CODEX_HOME:join(root,'codex'),HUB_CURSOR_ROOT:join(root,'cursor'),GIT_CONFIG_NOSYSTEM:'1'}
  const git=(cwd,...args)=>execFileSync('git',args,{cwd,env,encoding:'utf8',stdio:'pipe'}).trim()
  git(main,'init','-b','main')
  git(main,'config','user.name','Tester')
  git(main,'config','user.email','test@example.invalid')
  writeFileSync(join(main,'.gitignore'),'.env\n')
  writeFileSync(join(main,'file'),'initial')
  git(main,'add','.')
  git(main,'commit','-m','initial')
  git(root,'init','--bare','remote.git')
  git(main,'remote','add','origin',join(root,'remote.git'))
  const run=(action,args={},workspace=main)=>JSON.parse(execFileSync(process.execPath,[process.env.TEST_HUB_CLI||'hub.mjs',action,action==='sync'?'-':'--cached'],{env,input:JSON.stringify({workspace,...args}),stdio:'pipe'}))
  const trees=()=>run('worktree',{op:'list'}).trees
  const doOp=(op,row,opts={})=>run('worktree',{op,path:row.path,branch:row.branch,head:row.head,confirmed:true,...opts})
  const first=trees()[0]
  assert.throws(()=>doOp('remove',first,{name:'main'}))
  doOp('create',first,{name:'feature/test',base:'main',title:'test feature'})
  const child=trees()[1]
  const {path}=child
  const [{id}]=run('list',{},path).sessions
  assert.equal(run('resume',{id}).workspace,path)
  const folder=join(env.HUB_CURSOR_ROOT,path.slice(1).replaceAll('/','-'),'agent-transcripts')
  mkdirSync(folder,{recursive:true})
  writeFileSync(join(folder,'example.jsonl'),JSON.stringify({role:'user',message:{content:'/session resume '+id}}))
  const sessions=join(env.CODEX_HOME,'sessions')
  mkdirSync(sessions,{recursive:true})
  writeFileSync(join(sessions,'rollout-main.jsonl'),JSON.stringify({type:'session_meta',payload:{id:'main',cwd:main}})+'\n'+JSON.stringify({type:'event_msg',payload:{type:'user_message',message:'$session resume '+id}}))
  run('sync')
  const chats=run('resume',{id},path).chats
  assert.deepEqual(chats.map(c=>c.workspace).sort(),[main,path].sort())
  assert.deepEqual(run('list',{project:path.split('/').pop().toUpperCase()}).chats.map(c=>c.native),['cursor:example'])
  assert.deepEqual(run('list',{project:path}).chats.map(c=>c.native),['cursor:example'])
  assert.deepEqual(run('list',{project:'non-existent-project'}).chats,[])
  const handoff=run('resumePreview',{id,native:'codex:main',mode:'full',copy:true,filter:{summary:false,sources:[{native:'cursor:example',limit:1}]}})
  assert.equal(handoff.payload.workspace,main)
  assert.equal(handoff.payload.chats[0].native,'cursor:example')
  writeFileSync(join(main,'.env'),'test')
  doOp('copyEnv',child)
  assert.throws(()=>doOp('remove',child,{name:child.branch}))
  rmSync(join(path,'.env'))
  writeFileSync(join(path,'file'),'changed')
  assert.match(doOp('inspect',child).diff,/changed/)
  assert.throws(()=>doOp('remove',child,{name:child.branch}))
  doOp('stage',child,{name:'file'})
  doOp('commit',child,{message:'new change'})
  assert.throws(()=>doOp('push',child))
  const updated=trees()[1]
  doOp('push',updated)
  assert.equal(git(root,'--git-dir=remote.git','rev-parse','refs/heads/feature/test'),updated.head)
  assert.throws(()=>doOp('remove',updated,{name:updated.branch}))
  const into={to:main,toHead:first.head,toBranch:first.branch}
  doOp('check',updated,into)
  doOp('merge',updated,into)
  assert.equal(git(main,'rev-parse','HEAD'),updated.head)
  git(main,'branch','release',first.head)
  assert.match(doOp('check',updated,{to:main,toBranch:'release'}),/未发现合并冲突/)
  doOp('merge',updated,{to:main,toBranch:'release'})
  assert.equal(git(main,'rev-parse','refs/heads/release'),updated.head)
  assert.equal(git(main,'branch','--show-current'),first.branch)
  doOp('remove',updated,{name:updated.branch})
  assert.equal(trees().length,1)
  doOp('deleteBranch',trees()[0],{name:updated.branch})
  assert.equal(run('resume',{id}).chats.length,2)
  const ext=join(root,'external')
  git(main,'worktree','add','-b','external',ext)
  const external=trees()[1]
  assert.equal(external.managed,false)
  assert.throws(()=>doOp('bind',external,{id}))
  doOp('adopt',external)
  doOp('bind',external,{id})
  doOp('bind',external,{title:'bound later'})
  assert.ok(run('list',{},main).sessions.some(s=>s.title==='bound later'))
  writeFileSync(join(ext,'package.json'),JSON.stringify({scripts:{check:'node -e "console.log(12345)"'}}))
  assert.match(doOp('script',external,{name:'check'}),/12345/)
  assert.throws(()=>doOp('script',external,{name:'not-a-script'}))
  rmSync(join(ext,'package.json'))
  for(const p of [main,ext]){
    writeFileSync(join(p,'file'),p===main?'master edit':'conflicting edit')
    git(p,'commit','-am','diverge')
  }
  const [target,source]=trees()
  const conflict={to:main,toHead:target.head,toBranch:target.branch}
  assert.throws(()=>doOp('merge',source,conflict))
  assert.equal(git(main,'rev-parse','HEAD'),target.head)
  assert.equal(git(main,'status','--porcelain'),'')
  assert.equal(run('resume',{id}).workspace,ext)
})

test('hides archived and deleted Cursor and Codex chats while keeping active and pasted chats', t => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'hub-hide-')))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const workspace = join(base, 'repo')
  const cursorDir = join(base, 'cursor', workspace.slice(1).replaceAll('/', '-'), 'agent-transcripts')
  const codexHome = join(base, 'codex')
  mkdirSync(workspace, { recursive: true })
  mkdirSync(cursorDir, { recursive: true })
  mkdirSync(join(codexHome, 'sessions'), { recursive: true })
  mkdirSync(join(codexHome, 'archived_sessions'), { recursive: true })

  for (const id of ['cur-active', 'cur-archived', 'cur-deleted']) {
    writeFileSync(join(cursorDir, `${id}.jsonl`), JSON.stringify({ role: 'user', message: { content: id } }))
  }
  for (const [dir, id] of [['sessions', 'cdx-active'], ['sessions', 'cdx-archived'], ['sessions', 'cdx-deleted'], ['archived_sessions', 'cdx-folder-archived']]) {
    writeFileSync(join(codexHome, dir, `rollout-${id}.jsonl`),
      JSON.stringify({ type: 'session_meta', payload: { id, cwd: workspace } }) + '\n' +
      JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: id } }))
  }

  const cursorDb = new DatabaseSync(join(base, 'state.vscdb'))
  cursorDb.exec(`CREATE TABLE composerHeaders(composerId TEXT, value TEXT, lastUpdatedAt INTEGER, isArchived INTEGER);
    INSERT INTO composerHeaders VALUES('cur-active','{"name":"Cursor 活跃"}',100,0);
    INSERT INTO composerHeaders VALUES('cur-archived','{"name":"Cursor 已归档"}',200,1);`)
  cursorDb.close()

  const codexDb = new DatabaseSync(join(codexHome, 'state_5.sqlite'))
  codexDb.exec(`CREATE TABLE threads(id TEXT, name TEXT, title TEXT, updated_at INTEGER, archived INTEGER);
    INSERT INTO threads VALUES('cdx-active','Codex 活跃','Codex 活跃',100,0);
    INSERT INTO threads VALUES('cdx-archived','Codex 已归档','Codex 已归档',200,1);
    INSERT INTO threads VALUES('cdx-folder-archived','Codex 目录归档','Codex 目录归档',300,0);`)
  codexDb.close()

  const env = {
    ...process.env,
    HUB_HOME: join(base, 'data'),
    HUB_CURSOR_ROOT: join(base, 'cursor'),
    HUB_CURSOR_DB: join(base, 'state.vscdb'),
    CODEX_HOME: codexHome,
  }
  const cli = fileURLToPath(new URL('./hub.mjs', import.meta.url))
  const run = (cmd, payload = {}) => JSON.parse(execFileSync(process.execPath,
    cmd === 'sync' ? [cli, cmd] : [cli, cmd, '--cached'], {
    cwd: workspace, input: JSON.stringify({ workspace, ...payload }), env, encoding: 'utf8',
  }))

  run('sync')
  run('importChat', { provider: 'cursor', title: '手动粘贴', body: 'hello' })
  const natives = run('list').chats.map(c => c.native)
  assert.ok(natives.includes('cursor:cur-active'))
  assert.ok(natives.includes('codex:cdx-active'))
  assert.ok(natives.some(n => n.startsWith('cursor:paste-')))
  assert.ok(!natives.includes('cursor:cur-archived'))
  assert.ok(!natives.includes('cursor:cur-deleted'))
  assert.ok(!natives.includes('codex:cdx-archived'))
  assert.ok(!natives.includes('codex:cdx-deleted'))
  assert.ok(!natives.includes('codex:cdx-folder-archived'))
})
