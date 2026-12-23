import {readFileSync,writeFileSync} from 'node:fs'

// A separate browser-only document, with no native message bridge.
function demo(){
  const time=new Date(2026,4,12,14,32).getTime()
  const tasks=['星图 · 离线地图','收藏地点同步','路线分享卡片'].map((title,i)=>({
    title,id:'00000000-0000-4000-8000-00000000000'+(i+1),revision:3-i,updated:time-i*3600000
  }))
  const chats=['codex','cursor','claude','qoder','deepseek','trae'].map((client,i)=>({
    native:client+':demo-0'+(i+1),activity:time-i*600000,session:tasks[Math.floor(i/2)].id,
    title:['离线地图的增量更新','地图缓存与过期策略','收藏夹的冲突合并','收藏标签检索','分享卡片的配色','路径标注布局'][i],
    messages:[{role:'user',body:'请整理验收步骤。'},{role:'assistant',body:'**验收清单**\n\n- 检查离线状态\n- 恢复网络并重试\n- 确认已保存的数据没有变化'}]
  }))
  return async function(action,args={}){
    const task=tasks.find(t=>t.id===(args.task||args.id))
    const linked=chats.filter(c=>c.session===task?.id)
    const rows=chats.filter(c=>(!args.provider||c.native.startsWith(args.provider+':'))&&c.title.includes(args.title||''))
    switch(action){
      case 'current':return '/demo/star-atlas'
      case 'worktree':{
        const main='/demo/star-atlas'
        const branches=['main','feature/maps','feature/favorites']
        if(args.op==='list')return {main,branches,tasks,chats,trees:branches.map((branch,i)=>({
          branch,path:i?main+'-worktrees/'+branch.replace('/','-'):main,head:'a7bc90f2',tracking:'## '+branch,
          available:true,managed:i!==2,tasks:i===1?[{session:tasks[0].id,active:1}]:[],
          count:i===1?1:0,files:i===1?[' M src/maps.ts']:[]
        }))}
        if(args.op==='inspect')return {log:'a7bc90f2 2026-05-12 离线地图缓存',diff:args.path.endsWith('-maps')?'-const retries = 1\n+const retries = 3':'',staged:''}
        break
      }
      case 'hooks':if(args.action==='status')return {installed:['cursor','codex'].includes(args.provider)};break
      case 'setTheme':return true
      case 'list':return {sessions:args.archived?[]:tasks,chats:rows}
      case 'chatSnapshot':return {chats:rows,linked}
      case 'resume':case 'portable':case 'codexTarget':
        return {task,chats:action==='portable'&&args.mode!=='full'?[]:linked,budget:{truncated:false},
          point:{agent:'codex',created:task.updated,summary:[
            '已完成地图分区缓存，离线时可读取最近一次下载的数据。\n\n**下一步**　模拟网络中断，验证断点续传和缓存过期。','已完成合并策略。下一步验证并发修改。','已完成卡片布局。下一步检查深色模式。'
          ][tasks.indexOf(task)]}}
      case 'resumePreview':{
        const caps=new Map(args.filter?.sources.map(c=>[c.native,c.limit]))
        const sources=chats.filter(c=>c.session===args.id&&c.native!==args.native&&(!args.filter||caps.has(c.native)))
          .map(c=>({native:c.native,title:c.title,count:args.mode==='lite'?0:Math.min(c.messages.length,caps.get(c.native)??Infinity)}))
        return {summary:args.filter?.summary??true,tokens:args.mode==='lite'?90:240,limit:4096,members:chats.filter(c=>c.session===args.id).map(c=>c.native),sources}
      }
      case 'preview':return {messages:chats.find(c=>c.native===args.native).messages}
      case 'search':return chats.filter(c=>c.title.includes(args.query)).map(c=>({...c,role:'user',excerpt:c.title}))
      case 'bind': case 'unbind':
        chats.find(c=>c.native===args.native).session=action==='bind'?task.id:null
        return true
    }
    throw Error('演示模式 · 仅使用虚构数据，不连接客户端或写入本机。')
  }
}
const html=readFileSync('dist/AI Session Hub.app/Contents/Resources/index.html','utf8')
const start=html.indexOf('function call(action,args={})')
const end=html.indexOf('async function run(fn)',start)
if(start<0||end<start)throw Error('Bridge not found')
const output=(html.slice(0,start)+'const call=('+demo.toString()+')()\n'+html.slice(end))
  .replace('AI Session Hub</b>','AI Session Hub · Demo</b>')
  .replace("'本机数据库 · '+new Date().toLocaleTimeString()","'演示模式 · 虚构数据，仅在当前页面有效'")
if(output.includes('window.webkit.messageHandlers'))throw Error('Unexpected native bridge')
writeFileSync('dist/demo.html',output)
