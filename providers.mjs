import fs from 'node:fs'
import {join,basename,isAbsolute} from 'node:path'
import {homedir} from 'node:os'
import {createHash} from 'node:crypto'
import {zstdDecompressSync} from 'node:zlib'
import {parse as parseToml} from 'smol-toml'

export const clients=['cursor','codex','claude','qoder','deepseek','trae','antigravity','kiro','other']
export function configRoot(provider,home=homedir()){
  if(provider==='claude')return process.env.CLAUDE_CONFIG_DIR||join(home,'.claude')
  if(provider==='codex')return process.env.CODEX_HOME||join(home,'.codex')
  return join(home,'.'+provider)
}
export function extraRoots(workspace){
  const home=homedir()
  const hash=createHash('sha256').update(workspace).digest('hex').slice(0,20)
  const roots=[
    ['claude',join(configRoot('claude'),'projects',workspace.replace(/[^a-zA-Z0-9]/g,'-'))],
    ['qoder',join(configRoot('qoder'),'projects')],
    ['deepseek',join(home,'.dsh/sessions','--'+workspace.slice(1).replaceAll('/','-')+'--')],
  ]
  for(const client of ['.trae','.trae-cn']){
    const dir=join(home,client,'memory/projects')
    if(!fs.existsSync(dir))continue
    for(const entry of fs.readdirSync(dir,{withFileTypes:true}))
      if(entry.isDirectory()&&entry.name.endsWith('--p2-'+hash))roots.push(['trae',join(dir,entry.name)])
  }
  return roots
}

export function textContent(content){
  if(typeof content==='string')return content.trim()
  if(!Array.isArray(content))return ''
  return content.filter(p=>p?.type==='text'&&typeof p.text==='string').map(p=>p.text).join('\n').trim()
}

// Harness v4 appends independent Zstandard frames, sometimes several lines per frame.
export function harness(file,workspace){
  let bytes=fs.readFileSync(file), id, title, total=0
  const messages=[]
  while(bytes.length){
    const {buffer,engine}=zstdDecompressSync(bytes,{info:true,maxOutputLength:32*1024*1024})
    total+=buffer.length
    if(!engine.bytesWritten||total>128*1024*1024)throw Error('Invalid or oversized session')
    bytes=bytes.subarray(engine.bytesWritten)
    for(const line of buffer.toString('utf8').split('\n')){
      if(!line.trim())continue
      const row=JSON.parse(line)
      if(!id){
        if(row.type!=='session'||row.delegationDepth||!row.cwd||fs.realpathSync(row.cwd)!==workspace)return
        id=row.id
        continue
      }
      if(row.type==='session/title'&&typeof row.data?.title==='string')title=row.data.title
      const user=row.type==='user/message'
      if(!user&&row.type!=='assistant/message')continue
      const message=user?row.data:row.data?.message
      const body=textContent(message?.content)
      if(body)messages.push({role:user?'user':'assistant',body,time:Number(row.time)||null})
    }
  }
  if(id&&messages.length)return {id:'deepseek:'+id,messages,title}
}

export function memoryId(file){
  return basename(file).match(/^session_memory_([\w-]+)\.jsonl$/)?.[1]
}

// Resolve a dash-encoded directory name (e.g. Cursor/Claude project keys) back to an existing filesystem path.
function resolveEncodedPath(encoded, base='/'){
  if(!encoded)return null
  let entries
  try{entries=fs.readdirSync(base,{withFileTypes:true})}catch{return null}
  // Prefer longer directory names first so names containing hyphens match before shorter prefixes.
  const dirs=entries.filter(e=>e.isDirectory()&&!e.name.startsWith('.')).map(e=>e.name).sort((a,b)=>b.length-a.length)
  for(const name of dirs){
    const key=name.replace(/[^a-zA-Z0-9]/g,'-')
    if(encoded===key)return join(base,name)
    if(encoded.startsWith(key+'-')){
      const found=resolveEncodedPath(encoded.slice(key.length+1),join(base,name))
      if(found)return found
    }
  }
  return null
}

export function discoverProjects(home=homedir()){
  const map=new Map()
  const add=(raw,source)=>{
    if(typeof raw!=='string'||!isAbsolute(raw))return
    let real
    try{
      if(!fs.statSync(raw).isDirectory())return
      real=fs.realpathSync(raw)
    }catch{return}
    if(real===home||real==='/')return
    const set=map.get(real)??new Set()
    set.add(source)
    map.set(real,set)
  }
  // Codex: [projects."/path/to/repo"] in config.toml
  try{
    const toml=parseToml(fs.readFileSync(join(configRoot('codex',home),'config.toml'),'utf8'))
    if(toml?.projects && typeof toml.projects==='object'){
      for(const p of Object.keys(toml.projects))add(p,'codex')
    }
  }catch{}
  // Cursor: ~/.cursor/projects/<encoded-path>
  const cursorRoot=process.env.HUB_CURSOR_ROOT||join(home,'.cursor/projects')
  try{
    for(const entry of fs.readdirSync(cursorRoot,{withFileTypes:true})){
      if(!entry.isDirectory()||entry.name.startsWith('.'))continue
      const found=resolveEncodedPath(entry.name)
      if(found)add(found,'cursor')
    }
  }catch{}
  // Claude Code: ~/.claude/projects/-<encoded-path>
  const claudeRoot=join(configRoot('claude',home),'projects')
  try{
    for(const entry of fs.readdirSync(claudeRoot,{withFileTypes:true})){
      if(!entry.isDirectory()||!entry.name.startsWith('-'))continue
      const found=resolveEncodedPath(entry.name.slice(1))
      if(found)add(found,'claude')
    }
  }catch{}
  return [...map.entries()]
    .map(([path,sources])=>({path,name:basename(path),sources:[...sources]}))
    .sort((a,b)=>a.name.localeCompare(b.name,'zh-Hans-CN')||a.path.localeCompare(b.path))
}
