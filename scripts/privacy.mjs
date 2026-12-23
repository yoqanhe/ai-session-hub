import {readFileSync,readdirSync,lstatSync} from 'node:fs'
import {join,relative,resolve} from 'node:path'
import {homedir} from 'node:os'
import assert from 'node:assert/strict'

const rules=[
  ['personal path',/(?:\/Users\/|\/home\/|[A-Z]:\\Users\\)[\w.-]+[\\/]/i],
  ['private key',/-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/],
  ['access token',/\b(?:gh[pousr]_[\w-]{24,}|github_pat_[\w-]{30,}|sk-(?:proj-)?[\w-]{24,}|AKIA[0-9A-Z]{16}|xox[baprs]-[\w-]{20,}|npm_[a-zA-Z0-9]{32,})/],
  ['credential',/(?:password|passwd|api[_-]?key|access[_-]?token|client[_-]?secret|auth[_-]?token)["']?\s*[:=]\s*["']?[\w.+/=-]{12,}/i],
  ['authorization',/\bBearer\s+[A-Za-z0-9._~+/-]{20,}/i],
  ['URL credentials',/https?:\/\/[^/\s:@]+:[^/\s@]+@/],
  ['session identifier',/\b(?:cursor:|codex:|resume\s+|['"])(?!00000000-)[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\b/i]
]
function check(text,file){
  return rules.filter(([name,pattern])=>{
    if(name==='session identifier' && file==='desktop/bridge/extension/index.js'){
      // Fixed vendor routing constant. Never allow session IDs in fixtures.
      return pattern.test(text.replace(/app_id:'[a-f\d-]{36}'/,''))
    }
    return pattern.test(text)
  }).map(([name])=>name)
}
for(const sample of ['ghp_'+'x'.repeat(36),'password='+'x'.repeat(16),'/Users'+'/tester/project','-----BEGIN '+'PRIVATE KEY-----']){
  assert(check(sample,'sample').length)
}
const sensitive=/(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|id_(?:rsa|ed25519)|[^/]+\.(?:pem|key|p12|pfx|db|sqlite\d*|jsonl|log|zstd)(?:-wal|-shm)?)$/i
let files=0
function report(file,reason){
  console.error(file+': '+reason)
  process.exitCode=1
}
function visit(path){
  const file=relative('.',path)
  if(['node_modules','.git','dist'].includes(file))return
  const stat=lstatSync(path)
  if(stat.isSymbolicLink())return report(file,'symbolic link requires review')
  if(stat.isDirectory()){
    for(const child of readdirSync(path))visit(join(path,child))
    return
  }
  files++
  if(sensitive.test(file)&&file!=='.env.example')report(file,'private file type')
  const bytes=readFileSync(path)
  if(homedir().length>1&&bytes.includes(homedir()+'/'))report(file,'local home directory')
  if(bytes.includes(0))return
  for(const reason of check(bytes.toString(),file))report(file,reason)
}
visit(resolve('.'))
for(const file of process.argv.slice(2))visit(resolve(file))
console.log('Checked '+files+' files. Findings never include matched values.')
