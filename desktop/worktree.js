// Runs inside the desktop web view. Git mutations are only available on its private bridge.
const treesPane=$('treesPane')
document.addEventListener('pointerdown',e=>{
  for(const m of treesPane.querySelectorAll('.treeMoreMenu:not([hidden])')){
    if(!m.parentElement.contains(e.target)){
      m.hidden=true
      m.previousElementSibling?.setAttribute('aria-expanded','false')
    }
  }
})
let treeFilter='all', treeTask, treeProject, treeView
const treeName=t=>t.branch||'分离 HEAD · '+t.head?.slice(0,8)
function treeButton(parent,label,fn,cls){
  const b=add(parent,'button',label,cls)
  b.onclick=fn
  return b
}
function treeInput(box,label,value=''){
  const field=add(box,'label',label,'treeField')
  const input=add(field,'input')
  input.value=value
  return input
}
function branchSelect(parent,label,rows,current,select,placeholder='搜索'){
  const wrap=add(parent,'div','','treeSelect')
  add(wrap,'small',label)
  const trigger=add(wrap,'button','','treeSelectBtn')
  trigger.type='button'
  trigger.setAttribute('aria-expanded','false')
  const valueEl=add(trigger,'span',rows.find(([v])=>v===current)?.[1]||'')
  trigger.append(icon('ChevronDown'))
  const menu=add(wrap,'div','','treeSelectMenu')
  menu.hidden=true
  const filter=add(menu,'input','','treeSelectFilter')
  filter.type='text'
  filter.setAttribute('role','searchbox')
  filter.placeholder=placeholder
  filter.setAttribute('aria-label',placeholder)
  const list=add(menu,'div','','treeSelectList')
  let selectedValue=current
  const positionMenu=()=>{
    const r=trigger.getBoundingClientRect()
    const below=window.innerHeight-r.bottom-16
    const above=r.top-16
    menu.style.left=r.left+'px'
    menu.style.width=r.width+'px'
    if(below>=200||below>=above){
      menu.style.top=(r.bottom+6)+'px'
      menu.style.bottom=''
      list.style.maxHeight=Math.max(120,Math.min(260,below-56))+'px'
    }else{
      menu.style.top=''
      menu.style.bottom=(window.innerHeight-r.top+6)+'px'
      list.style.maxHeight=Math.max(120,Math.min(260,above-56))+'px'
    }
  }
  const toggle=open=>{
    menu.hidden=!open
    trigger.setAttribute('aria-expanded',String(open))
    if(open){
      filter.value=''
      render()
      positionMenu()
      filter.focus()
    }
  }
  const render=()=>{
    list.replaceChildren()
    const q=filter.value.trim().toLowerCase()
    const matched=rows.filter(([,text])=>!q||text.toLowerCase().includes(q))
    for(const [value,text] of matched){
      const item=add(list,'button','','treeSelectItem')
      item.type='button'
      item.title=text
      add(item,'span',text)
      if(value===selectedValue){
        item.setAttribute('aria-pressed','true')
        item.append(icon('Check'))
      }
      item.onclick=()=>{
        selectedValue=value
        valueEl.textContent=text
        select(value)
        toggle(false)
        trigger.focus()
      }
    }
    if(!matched.length)add(list,'small','没有匹配项','treeSelectEmpty')
  }
  trigger.onclick=()=>toggle(menu.hidden)
  filter.oninput=render
  wrap.onkeydown=e=>{
    if(e.key==='Escape'&&!menu.hidden){e.preventDefault();e.stopPropagation();toggle(false);trigger.focus()}
  }
  parent.addEventListener('pointerdown',e=>{if(!menu.hidden&&!wrap.contains(e.target))toggle(false)})
}
async function trees(reset=false){
  const data=await call('worktree',{op:'list'})
  const {main,tasks}=data
  if(reset||treeProject!==main){
    treeTask=tasks.find(t=>t.id===selected)?.id||tasks[0]?.id
    treeFilter='all'
  }
  treeProject=main
  if(!tasks.some(t=>t.id===treeTask))treeTask=tasks[0]?.id
  treeView=data
  panel('trees')
  paintTrees()
}
function paintTrees(){
  const {main,trees:items,branches,tasks}=treeView
  const task=tasks.find(t=>t.id===treeTask)
  const root=items[0]
  treesPane.replaceChildren()
  const top=add(treesPane,'div','','row treeTop')
  add(top,'h2',items.length+' 个工作区')
  button(top,'刷新',()=>trees())
  const create=treeButton(top,'＋ 新建工作区',()=>dialog(create,root,'create','新建工作区'),'primary')
  add(treesPane,'small',main)
  if(tasks.length)branchSelect(treesPane,'当前任务 · 选择后可绑定工作区或在指定目录继续',tasks.map(t=>[t.id,t.title]),treeTask,id=>{treeTask=id;paintTrees()},'搜索任务名称')
  const filters=segments(treesPane,'工作区筛选',{all:'全部',task:'已绑定当前任务',dirty:'有变更',external:'未纳管'},treeFilter,()=>{
    treeFilter=filters.value
    paintTrees()
  })
  const cards=add(treesPane,'div')
  for(const t of items){
    const primary=t.path===main
    const bound=t.tasks.find(x=>x.session===treeTask)
    if(treeFilter==='task'&&!bound||treeFilter==='dirty'&&!t.count||treeFilter==='external'&&t.managed)continue
    const card=add(cards,'article','','treeCard')
    const row=add(card,'div','','row')
    add(row,'b',treeName(t))
    add(row,'span',primary?'主工作区':!t.available?'目录不可用':t.locked?'已锁定':!t.managed?'只读':bound?.active?'任务默认':'已纳管','badge')
    if(t.available)add(row,'small',t.pending?'Git 操作未完成':t.count?t.count+' 个文件变更':'工作区干净',t.count?'':'on')
    add(card,'small',t.path)
    if(!t.available)continue
    const chatCount=treeView.chats.filter(c=>(c.workspace||main)===t.path)
    if(chatCount.length)add(card,'small',chatCount.length+' 条关联聊天 · '+[...new Set(chatCount.map(c=>providers[c.native.split(':')[0]]))].join(' / '))
    add(card,'p',t.head?.slice(0,8)+' · '+t.tracking.slice(3))
    const links=add(card,'div','','row')
    for(const link of t.tasks){
      const linked=tasks.find(x=>x.id===link.session)
      if(linked)button(links,'↗ '+linked.title,()=>{archived=false;return list(0,linked.id)},'ghost')
    }
    const actions=add(card,'div','','row')
    function action(op,label,cls){
      const anchor=treeButton(actions,label,()=>dialog(anchor,t,op,label),cls)
    }
    button(actions,'变更与提交记录',async()=>{
      if(card.querySelector('pre')){card.querySelector('pre').remove();return}
      const r=await call('worktree',{op:'inspect',path:t.path})
      add(card,'pre',[t.files.join('\n'),'已暂存',r.staged||'无','未暂存',r.diff||'无','最近提交',r.log].join('\n\n'))
    })
    for(const [label,terminal] of [['Finder',false],['终端',true]])button(actions,label,async()=>{
      await call('openFolder',{folder:t.path,terminal})
    })
    if(t.locked||t.pending)continue
    if(!t.managed){action('adopt','纳入管理');continue}
    action('bindTask','关联任务…')
    if(task){
      if(!bound?.active)action('bind','设为任务默认')
      if(bound)action('unbind','解除绑定')
      if(bound)action('launch','在工具中打开','primary')
    }
    const moreWrap=add(actions,'div','','treeMoreWrap')
    const more=treeButton(moreWrap,'更多操作',()=>{
      const open=extra.hidden
      for(const m of treesPane.querySelectorAll('.treeMoreMenu'))if(m!==extra){
        m.hidden=true
        m.previousElementSibling?.setAttribute('aria-expanded','false')
      }
      extra.hidden=!open
      more.setAttribute('aria-expanded',String(open))
      if(open){
        const r=more.getBoundingClientRect()
        const below=window.innerHeight-r.bottom-12
        const above=r.top-12
        extra.style.right=Math.max(8,window.innerWidth-r.right)+'px'
        if(below>=260||below>=above){
          extra.style.top=(r.bottom+6)+'px'
          extra.style.bottom=''
          extra.style.maxHeight=Math.max(140,Math.min(360,below))+'px'
        }else{
          extra.style.top=''
          extra.style.bottom=(window.innerHeight-r.top+6)+'px'
          extra.style.maxHeight=Math.max(140,Math.min(360,above))+'px'
        }
      }
    },'treeMoreBtn')
    more.setAttribute('aria-expanded','false')
    more.append(icon('ChevronDown'))
    const extra=add(moreWrap,'div','','treeMoreMenu')
    extra.hidden=true
    const closeMenu=()=>{extra.hidden=true;more.setAttribute('aria-expanded','false')}
    moreWrap.onkeydown=e=>{if(e.key==='Escape'&&!extra.hidden){e.preventDefault();closeMenu();more.focus()}}
    const group=(label,options)=>{
      add(extra,'div',label,'treeMoreGroup')
      for(const [op,text] of options){
        const b=treeButton(extra,text,()=>{closeMenu();dialog(more,t,op,text)},'treeMoreItem'+(['remove','deleteBranch'].includes(op)?' danger':''))
      }
    }
    group('环境',[['install','安装依赖'],['script','运行脚本'],...primary?[]:[['copyEnv','复制 .env']]])
    if(t.branch){
      group('代码',[['stage','暂存路径'],['commit','提交已暂存'],['pull','拉取更新'],['push','推送 origin']])
      if(items.length>1)group('整合',[['check','检查冲突'],['merge','合并到…']])
      group('收尾',primary?[['deleteBranch','删除已合并分支']]:[['remove','清理工作区']])
    }
    if(task&&bound)group('任务',[['archive','归档任务']])
  }
  if(!cards.childElementCount)add(cards,'p','没有匹配的工作区。')
  function dialog(anchor,t,op,label){
    const args={op,path:t.path,head:t.head,branch:t.branch||'',confirmed:true}
    taskPopup(anchor,{},null,label,(box,close)=>{
      box.classList.add('treeDialog')
      const head=add(box,'div','','treeDialogHead')
      add(head,'h2',label)
      add(head,'b',treeName(t))
      add(head,'small',t.path)
      const body=add(box,'div','','treeDialogBody')
      const values={}
      const field=(key,title,value)=>{values[key]=treeInput(body,title,value)}
      let client='codex', existing, bindChoice
      if(['bind','unbind','archive','launch'].includes(op)){
        args.id=task.id
        add(body,'p','任务 · '+task.title)
      }
      if(op==='create'){
        args.base=branches.includes(t.branch)?t.branch:branches[0]
        branchSelect(body,'基础分支',branches.map(v=>[v,v]),args.base,v=>args.base=v,'搜索分支名')
        field('name','新分支名')
        const path=add(body,'small')
        values.name.oninput=()=>path.textContent=main+'-worktrees/'+values.name.value.trim().replaceAll('/','-')
        values.name.oninput()
        const options=[...tasks.map(x=>[x.id,x.title]),['new','同时创建任务'],['','暂不绑定']]
        let choice=task?.id||'new'
        const pick=value=>{
          choice=value
          args.id=choice&&choice!=='new'?choice:undefined
          values.title.parentElement.hidden=choice!=='new'
          values.title.disabled=choice!=='new'
        }
        branchSelect(body,'绑定任务',options,choice,pick,'搜索任务名称')
        field('title','新任务名称')
        pick(choice)
        add(body,'p','只检出已提交内容。创建后可在更多操作中初始化环境。')
      }
      if(op==='bindTask'){
        bindChoice=t.tasks.find(x=>x.active)?.session||task?.id||'new'
        const options=[...tasks.map(x=>[x.id,x.title]),['new','同时创建任务']]
        if(!options.some(([v])=>v===bindChoice))bindChoice='new'
        branchSelect(body,'选择要关联的任务',options,bindChoice,v=>{
          bindChoice=v
          values.title.parentElement.hidden=v!=='new'
          values.title.disabled=v!=='new'
        },'搜索任务名称')
        field('title','新任务名称')
        values.title.parentElement.hidden=bindChoice!=='new'
        values.title.disabled=bindChoice!=='new'
        add(body,'p','关联后，此工作区将成为该任务的默认目录。已有的其他任务绑定不会被删除，可在对应任务的工作区页解除绑定。')
      }
      if(op==='launch'){
        const options=add(body,'div')
        const chatBox=add(body,'div')
        const render=()=>{
          chatBox.replaceChildren()
          const candidates=treeView.chats.filter(c=>c.session===task.id&&(c.workspace||main)===t.path&&c.native.startsWith(client+':')&&!c.native.includes(':paste-'))
          existing=candidates[0]?.native
          branchSelect(chatBox,'此工作区的聊天',[...candidates.map(c=>[c.native,c.title]),[undefined,'新建对话']],existing,v=>existing=v,'搜索聊天标题')
        }
        branchSelect(options,'开发工具',launchClients.map(c=>[c,providers[c]]),client,c=>{client=c;render()},'搜索开发工具')
        render()
        add(body,'p','仅打开原会话或预填恢复指令。跨工作区同步请返回任务，选择「自定义同步」。')
      }
      if(op==='merge'||op==='check'){
        const checkedOut=new Set(items.map(x=>x.branch).filter(Boolean))
        const treeTargets=items.filter(x=>x!==t&&x.managed&&x.available&&x.branch&&!x.locked)
          .map(x=>({value:{path:x.path,head:x.head,branch:x.branch},label:x.path===main?`${x.branch}（主仓库当前分支）`:`${x.branch}（工作区）`}))
        const branchTargets=branches.filter(b=>b!==t.branch&&!checkedOut.has(b))
          .map(b=>({value:{path:main,branch:b},label:`${b}（主仓库其他分支）`}))
        const allTargets=[...treeTargets,...branchTargets]
        const set=x=>{args.to=x.path;args.toBranch=x.branch;if(x.head)args.toHead=x.head;else delete args.toHead}
        if(!allTargets.length){add(body,'p','没有可合并的其他本地分支或已纳管工作区。');const foot=add(box,'div','','treeDialogFoot');const r=add(foot,'div','','row');treeButton(r,'关闭',close);return}
        set(allTargets[0].value)
        branchSelect(body,'将上述分支合并到',allTargets.map(x=>[x.value,x.label]),allTargets[0].value,set,'搜索目标分支')
        add(body,'p',op==='check'?'仅进行冲突检查，不更新分支。':'检查冲突后更新目标分支，必要时创建合并提交；若合并到主仓库其他分支，完成后会自动切回主仓库原分支。')
      }
      const notes={
        adopt:'信任此工作区后允许执行 Git 操作，聊天将纳入主项目索引。请仅纳管可信目录。',
        install:'根据锁文件使用 pnpm、Yarn 或 npm 安装，可能联网并执行项目及依赖脚本。仅在信任项目时继续。',
        script:'将执行项目代码，请只运行已核对的脚本。',copyEnv:'从主工作区复制 .env，可能包含密钥。仅复制到受信任且已忽略该文件的工作区，不覆盖已有文件。',
        pull:'从 origin 获取同名分支，仅允许快进更新。',push:'将当前分支提交发送至 origin 同名分支并设置上游。',commit:'仅提交已暂存的内容，可能触发 Git Hooks。',
        remove:'将删除工作区目录。仅允许已合并至主工作区且不含本地变更或忽略文件的分支。保留分支和会话。',
        deleteBranch:'仅删除合并至主工作区且没有被检出的本地分支。',archive:'保留工作区、聊天和任务历史，关闭自动同步。'
      }
      if(notes[op])add(body,'p',notes[op])
      if(op==='stage'){add(body,'pre',t.files.join('\n'));field('name','输入相对路径，目录会暂存其全部变更')}
      if(op==='script')field('name','package.json 脚本名')
      if(op==='commit'){add(body,'pre',t.files.join('\n'));field('message','提交说明')}
      if(op==='deleteBranch'||op==='remove')field('name','输入完整分支名确认')
      const foot=add(box,'div','','treeDialogFoot')
      const error=add(foot,'small','','danger')
      const footer=add(foot,'div','','row')
      treeButton(footer,'取消',close)
      treeButton(footer,'确认'+label.replace('…',''),()=>{
        for(const [key,input] of Object.entries(values)){
          if(input.disabled)continue
          if(!input.value.trim()){error.textContent='请填写必填项';input.focus();return}
          args[key]=input.value.trim()
        }
        close()
        run(async()=>{
          if(op==='launch'){
            await call('worktree',{op:'route',path:t.path})
            await call('continueTask',{folder:t.path,client,task:task.id,title:task.title,mode:resumeMode,native:existing})
            return '已请求打开 '+providers[client]+' · '+treeName(t)
          }
          if(op==='archive'){
            await call('archive',{id:task.id,archived:true})
            await list()
            return '任务已归档'
          }
          if(op==='bindTask'){
            args.op='bind'
            args.id=bindChoice&&bindChoice!=='new'?bindChoice:undefined
            if(bindChoice!=='new')delete args.title
          }
          const result=await call('worktree',args)
          const next=await call('worktree',{op:'list'})
          if((op==='create'||op==='bindTask')&&args.title)treeTask=next.tasks[0]?.id
          treeFilter='all'
          treeView=next
          paintTrees()
          $('settings').scrollTop=0
          const report=add(treesPane,'pre',result||'操作完成','treeReport')
          treesPane.prepend(report)
          return '工作区已更新'
        })
      },['remove','deleteBranch'].includes(op)?'destructive':'primary')
      ;(Object.values(values)[0]||footer.firstChild).focus()
    })
  }
}
$('trees').onclick=()=>run(()=>trees(true))
