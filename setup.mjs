import {parse} from 'smol-toml'
import {isDeepStrictEqual} from 'node:util'
import {readFileSync,writeFileSync,lstatSync,mkdirSync,renameSync,unlinkSync} from 'node:fs'
import {homedir} from 'node:os'
import {join,dirname} from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {configure} from './hooks.mjs'

const mark=text=>text+'\n<!-- AI Session Hub '+createHash('sha256').update(text).digest('hex')+' -->\n'
const name='ai-session-hub'
const script=join(import.meta.dirname,'hub.mjs')
const entry={command:process.execPath,args:['--no-warnings',script,'mcp']}
const quote=s=>"'"+s.replaceAll("'","'\\''")+"'"
const placeholder='node /absolute/path/to/ai-session-hub/hub.mjs'
const hubCommand=/^(?:node|'[^'\n]+') '?\/[^'\n`]*\/(?:ai-session-hub|AI Session Hub\.app\/Contents\/Resources\/runtime)\/hub\.mjs'?$/

// Manual installs copy the template and only fill in the hub.mjs path, without the ownership mark.
function owned(old,source){
  if(old===null||old===source)return true
  if(old===mark(old.slice(0,old.lastIndexOf('\n<!-- AI Session Hub '))))return true
  const [head,tail]=source.split(placeholder)
  return tail!==undefined && old.length>head.length+tail.length && old.startsWith(head) && old.endsWith(tail) &&
    hubCommand.test(old.slice(head.length,old.length-tail.length))
}

function read(file){
  const stat=lstatSync(file,{throwIfNoEntry:false})
  if(!stat)return null
  if(!stat.isFile())throw Error('非普通文件')
  return readFileSync(file,'utf8')
}

function commit(changes){
  function put(file,text){
    if(text===null)return unlinkSync(file)
    mkdirSync(dirname(file),{recursive:true,mode:0o700})
    const tmp=file+'.'+randomUUID()
    writeFileSync(tmp,text,{mode:0o600,flag:'wx'})
    renameSync(tmp,file)
  }
  const done=[]
  try {
    for(const change of changes){
      const {file,before,after}=change
      if(read(file)!==before)throw Error('配置已被其他程序修改，请刷新重试')
      put(file,after)
      done.push(change)
    }
  }catch(error){
    for(const {file,before,after} of done.reverse()){
      if(read(file)===after)put(file,before)
    }
    throw error
  }
}

function mcp(cursor,text,action){
  const json=cursor?JSON.parse(text??'{}'):parse(text??'')
  const key=cursor?'mcpServers':'mcp_servers'
  const servers=json?.[key]??{}
  if(!json || typeof json!=='object'||Array.isArray(json)||typeof servers!=='object'||Array.isArray(servers))throw Error()
  const old=servers[name]
  if(old!==undefined){
    const args=old?.args
    const path=args?.at(-2)
    if(!Array.isArray(args)||args.at(-1)!=='mcp'||typeof path!=='string'||
      !(path===script||path.endsWith('/ai-session-hub/hub.mjs')||path.endsWith('/AI Session Hub.app/Contents/Resources/runtime/hub.mjs')))throw Error()
  }
  if(action==='status'||(!old&&action==='remove'))return {installed:!!old}
  if(action==='remove')delete servers[name]
  else servers[name]={...old,...entry}
  json[key]=servers
  if(cursor)return {after:JSON.stringify(json,null,2)+'\n'}
  // Only edit Hub's table. Reject nonstandard TOML layouts instead of rewriting unrelated settings.
  const header='[mcp_servers.ai-session-hub]'
  const lines=(text??'').split('\n')
  let start=lines.findIndex(l=>l.trim()===header)
  if(old && start<0)throw Error()
  if(!old){
    start=lines.length
    lines.push(header,'')
  }
  let end=start+1
  while(end<lines.length && !/^\s*\[/.test(lines[end]))end++
  const body=lines.slice(start+1,end)
  const keep=body.filter(l=>!/^\s*(command|args)\s*=/.test(l))
  if(action==='remove'){
    if(keep.some(l=>l.trim()&&!l.trim().startsWith('#')))throw Error()
    lines.splice(start,end-start,...keep)
  }else{
    lines.splice(start+1,body.length,'command = '+JSON.stringify(entry.command),'args = '+JSON.stringify(entry.args),...keep)
  }
  const after=lines.join('\n')
  const actual=parse(after)
  if(!actual[key]&&!Object.keys(servers).length)delete json[key]
  if(!isDeepStrictEqual(JSON.parse(JSON.stringify(actual)),JSON.parse(JSON.stringify(json))))throw Error()
  return {after}
}

export function setup({action,provider}){
  const changes=[]
  const results={}
  const home=homedir()
  for(const client of ['cursor','codex']){
    if(provider!=='all' && client!==provider)continue
    const cursor=client==='cursor'
    const root=cursor?join(home,'.cursor'):process.env.CODEX_HOME||join(home,'.codex')
    const skill=cursor?join(root,'commands/session.md'):join(home,'.agents/skills/session/SKILL.md')
    const config=join(root,cursor?'mcp.json':'config.toml')
    let current=skill,reason='Skill 文件含非 AI Session Hub 写入的内容'
    const plan=(file,after)=>{
      const before=read(file)
      if(before!==after)changes.push({file,before,after})
    }
    try{
      const source=read(join(import.meta.dirname,'integrations',client,cursor?'session.md':'session/SKILL.md'))
      const content=source.replace(placeholder,()=>quote(process.execPath)+' '+quote(script))
      const old=read(skill)
      if(!owned(old,source))throw Error()
      if(action==='install')plan(skill,mark(content))
      if(action==='remove')plan(skill,null)
      current=config
      reason=cursor?'MCP 配置不是合法 JSON，或 ai-session-hub 条目已被修改':'MCP 配置格式不受支持，或 ai-session-hub 条目已被修改'
      const server=mcp(cursor,read(config),action)
      if(server.after!==undefined)plan(config,server.after)
      current=join(root,'hooks.json')
      reason='Hook 配置不是合法 JSON 或结构异常'
      const hook=configure(action,client,home,plan)
      results[client]={skill:old!==null,mcp:server.installed,hook:hook.installed,root}
    }catch(cause){
      const detail=['EACCES','EPERM'].includes(cause?.code)?'没有读写权限':cause?.message==='非普通文件'?'不是普通文件':reason
      const error=detail+'，已保留原文件：'+current
      if(action!=='status')throw Error(error)
      results[client]={error}
    }
  }
  if(action!=='status'){
    commit(changes)
    return setup({action:'status',provider:'all'})
  }
  return {clients:results,node:process.version,home,mcpConfig:{mcpServers:{[name]:entry}}}
}

export function installContextHooks(providers,automatic){
  const changes=[]
  for(const provider of providers){
    configure(automatic?'both':'prompt',provider,homedir(),(file,after)=>{
      const before=read(file)
      if(before!==after)changes.push({file,before,after})
    })
  }
  commit(changes)
}
