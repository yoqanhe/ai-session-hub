import {readFileSync,writeFileSync,readdirSync,copyFileSync} from 'node:fs'
import {dirname,resolve} from 'node:path'
const [resources,inputs]=process.argv.slice(2)
const read=file=>readFileSync(file,'utf8')
const dirs=new Set(['node_modules/marked','node_modules/dompurify','node_modules/lucide-react','node_modules/monaco-editor'])
for(const file of JSON.parse(read(inputs))){
  const dir=file.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0]
  if(dir)dirs.add(dir)
}
const nodeLicense=read(process.env.NODE_LICENSE_FILE||resolve(dirname(process.execPath),'../LICENSE'))
if(!nodeLicense.includes('Node.js contributors'))throw Error('Set NODE_LICENSE_FILE to the full LICENSE from this Node.js release')
const theme=JSON.parse(read('node_modules/@astryxdesign/theme-neutral/package.json'))
const astryx=read('LICENSE').replace('AI Session Hub contributors','Meta Platforms, Inc.')
const notices=[read('THIRD_PARTY_NOTICES.md'),theme.name+' '+theme.version,astryx]
for(const dir of [...dirs].sort()){
  const {name,version,license}=JSON.parse(read(dir+'/package.json'))
  const files=readdirSync(dir).filter(f=>/^(license|notice|copyright)(\.|$)/i.test(f))
  if(!files.some(f=>/^license/i.test(f)))throw Error('Missing license for '+name)
  notices.push(name+' '+version+' '+license,...files.map(f=>read(dir+'/'+f)))
}
notices.push('Node.js '+process.version,nodeLicense)
writeFileSync(resources+'/THIRD_PARTY_NOTICES.txt',notices.join('\n\n'))
copyFileSync('LICENSE',resources+'/LICENSE.txt')
