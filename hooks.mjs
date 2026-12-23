import {configRoot} from './providers.mjs'
import { homedir } from 'node:os'
import { join, isAbsolute, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync, mkdirSync, renameSync, lstatSync } from 'node:fs'

export function target(provider, event, submit=false) {
  const cursor = provider === 'cursor'
  if (!['cursor','codex','claude','qoder'].includes(provider)) return
  const expected=submit?(cursor?'beforeSubmitPrompt':'UserPromptSubmit'):(cursor?'stop':'Stop')
  if (submit && !['cursor','codex'].includes(provider)) return
  if ((submit || event.hook_event_name) && event.hook_event_name !== expected) return
  if (cursor && event.workspace_roots?.length !== 1) return
  const workspace = cursor ? event.workspace_roots[0] : event.cwd
  const id = cursor ? (event.conversation_id??event.session_id) : event.session_id
  if (typeof workspace !== 'string' || !isAbsolute(workspace) ||
      typeof id !== 'string' || !/^[\w-]+$/.test(id)) return
  return { workspace, native: provider + ':' + id }
}

const quote = value => "'" + value.replaceAll("'", "'\\''") + "'"
const script = fileURLToPath(new URL('./hub.mjs', import.meta.url))
export function configure(action, provider, home = homedir(), plan) {
  const cursor = provider === 'cursor'
  const file=join(configRoot(provider,home),['claude','qoder'].includes(provider)?'settings.json':'hooks.json')
  const exists = lstatSync(file,{throwIfNoEntry:false})
  if (exists && !exists.isFile()) throw Error('Expected regular file: ' + file)
  const config = exists ? JSON.parse(readFileSync(file,'utf8')) : {}
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw Error('Invalid config')
  config.hooks ??= {}
  if (typeof config.hooks !== 'object' || Array.isArray(config.hooks)) throw Error('Invalid hooks')
  function update(submit,action){
    const key = submit ? (cursor?'beforeSubmitPrompt':'UserPromptSubmit') : (cursor?'stop':'Stop')
    const verb=submit?'prompt':'hook'
    const suffix = ' ' + quote(script) + ' '+verb+' ' + provider
    const command = quote(process.execPath) + suffix
    const ours = handler => typeof handler?.command === 'string' && (handler.command.endsWith(suffix) || handler.command.endsWith(`/ai-session-hub/hub.mjs' ${verb} ${provider}`) || handler.command.endsWith(`/AI Session Hub.app/Contents/Resources/runtime/hub.mjs' ${verb} ${provider}`))
    const entries = config.hooks[key] ?? []
    if (!Array.isArray(entries)) throw Error('Invalid ' + key)
    const installed = entries.some(e => cursor ? ours(e) : e.hooks?.some(ours))
    if (action === 'status' || (!installed && action === 'remove')) return {file,installed}
    const kept = entries.flatMap(e => {
      if (cursor) return ours(e) ? [] : [e]
      if (!e.hooks?.some(ours)) return [e]
      const hooks = e.hooks.filter(h => !ours(h))
      return hooks.length ? [{...e,hooks}] : []
    })
    if (action === 'install') {
      if (cursor) config.version ??= 1
      kept.push(cursor ? {command} : {hooks:[{type:'command',command,timeout:10}]})
    } else if (action !== 'remove') throw Error('Invalid action')
    if(submit && !kept.length)delete config.hooks[key]
    else config.hooks[key] = kept
  }
  const supported=['cursor','codex'].includes(provider)
  const status=update(false,'status')
  const prompt=supported && update(true,'status').installed
  if(action==='status')return {...status,prompt}
  if(action==='remove'&&!status.installed&&!prompt)return status
  if(action!=='prompt')update(false,action==='both'?'install':action)
  if(supported && (action==='prompt'||action==='both'||prompt))
    update(true,action==='remove'?'remove':'install')
  if(plan) {
    plan(file,JSON.stringify(config,null,2)+'\n')
    return {file,installed:action==='install'}
  }
  mkdirSync(dirname(file),{recursive:true})
  const tmp = file + '.' + process.pid + '.tmp'
  writeFileSync(tmp,JSON.stringify(config,null,2)+'\n',{flag:'wx',mode:0o600})
  renameSync(tmp,file)
  return {file,installed:action==='install'}
}
