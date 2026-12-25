import {build} from 'esbuild'
import {marked} from 'marked'
import {readFileSync,writeFileSync,copyFileSync} from 'node:fs'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {FolderOpen,RefreshCw,History,Search,Plus,Archive,Link2,Unlink,MessagesSquare,PanelLeft,BookOpen,Settings2,FileText,ArrowUpRight,Inbox,Database,Eye,ChevronDown,Copy,Sun,Moon,Monitor,Check,Pencil,Trash2,ArchiveRestore} from 'lucide-react'

const out=process.argv[2]
const read=file=>readFileSync(file,'utf8')
const theme='node_modules/@astryxdesign/theme-neutral/'
const source=read(theme+'dist/theme.css')
// Convert light-dark() pairs to media queries for older macOS WebKit.
const pairs=[...source.matchAll(/(--color-[\w-]+): light-dark\((#[\da-f]+), (#[\da-f]+)\);/gi)]
const colors=n=>pairs.map(m=>m[1]+':'+m[n]+';').join('')
const radius=source.match(/--radius-[\w-]+: [\d.]+(?:px|rem);/g)
if(!radius || !pairs.length)throw Error('Neutral theme tokens missing')
const fonts=read(theme+'fonts.css').replace(/url\('(.+?)'\)/g,(_,file)=>
  'url(data:font/woff2;base64,'+readFileSync(theme+file).toString('base64')+')')
const css=fonts+':root{'+colors(2)+radius.join('')+'}@media(prefers-color-scheme:dark){:root:not([data-theme=light]){'+colors(3)+'}}:root[data-theme=dark]{'+colors(3)+'color-scheme:dark}:root[data-theme=light]{color-scheme:light}'+read('desktop/ui.css')
const icons={FolderOpen,RefreshCw,History,Search,Plus,Archive,Link2,Unlink,MessagesSquare,PanelLeft,BookOpen,Settings2,FileText,ArrowUpRight,Inbox,Database,Eye,ChevronDown,Copy,Sun,Moon,Monitor,Check,Pencil,Trash2,ArchiveRestore}
const sprite=Object.entries(icons).map(([name,icon])=>{
  const svg=renderToStaticMarkup(createElement(icon,{strokeWidth:1.8}))
  return '<symbol id="i'+name+'" viewBox="0 0 24 24">'+svg+'</symbol>'
}).join('')
const bundle=await build({entryPoints:['desktop/markdown.mjs'],bundle:true,write:false,
  format:'iife',globalName:'chatMarkdown',target:'safari15',minify:true})
await build({entryPoints:['desktop/monaco-diff.mjs'],bundle:true,outfile:out+'/monaco-diff.js',
  format:'iife',globalName:'hubMonacoDiff',target:'safari15',minify:true,loader:{'.ttf':'dataurl'}})
const html=read('desktop/index.html').replace('/* worktree panel */',()=>read('desktop/worktree.js')).replace('APP_ICON',readFileSync('dist/SessionHub.png').toString('base64'))
const nativeControl=/<(?:select|option|datalist|details|summary)\b|(?:add|createElement)\([^)]*?['"](?:select|option|datalist|details|summary)['"]\s*\)|<input[^>]+type=['"](?!text['"])/i
if(nativeControl.test(html) || !css.includes('-webkit-appearance:none'))
  throw Error('Use custom controls from desktop/index.html and reset native WebKit appearance')
writeFileSync(out+'/index.html',html.replace('/* markdown bundle */',()=>bundle.outputFiles[0].text).replace('<!-- guide -->',()=>marked.parse(read('desktop/guide.md'))).replace('/* theme */',()=>css).replace('<!-- icons -->',sprite))
copyFileSync(theme+'fonts/figtree.LICENSE.txt',out+'/Figtree-LICENSE.txt')
copyFileSync('node_modules/lucide-react/LICENSE',out+'/Lucide-LICENSE.txt')
