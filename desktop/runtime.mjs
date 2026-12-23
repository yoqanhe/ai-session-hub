import {build} from 'esbuild'
import {writeFileSync,copyFileSync,mkdirSync} from 'node:fs'
const out=process.argv[2]
copyFileSync(process.execPath,out+'/node')
for(const path of ['integrations/cursor/session.md','integrations/codex/session/SKILL.md']){
  mkdirSync(out+'/'+path.slice(0,path.lastIndexOf('/')),{recursive:true})
  copyFileSync(path,out+'/'+path)
}
const result=await build({metafile:true,
  entryPoints:['hub.mjs'],outdir:out,bundle:true,platform:'node',target:'node22',
  format:'esm',splitting:true,outExtension:{'.js':'.mjs'},chunkNames:'lib-[hash]',
  banner:{js:"import {createRequire as hubRequire} from 'node:module'; const require=hubRequire(import.meta.url);"}
})
writeFileSync(process.argv[3],JSON.stringify(Object.keys(result.metafile.inputs)))
