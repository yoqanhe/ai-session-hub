import {execFileSync,spawn} from 'node:child_process'
import {readdirSync,existsSync,realpathSync,readFileSync,statSync,lstatSync,copyFileSync,constants,chmodSync,mkdirSync,writeFileSync} from 'node:fs'
import {join,dirname,basename,resolve,relative,isAbsolute} from 'node:path'
import {homedir,tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'

function run(cwd,bin,args,timeout=30000){
  const env={...process.env,GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0',LC_ALL:'C'}
  for(const key of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR'])delete env[key]
  if(bin!=='git'){
    const home=homedir()
    const dirs=[join(home,'.local/bin'),join(home,'.volta/bin'),join(home,'Library/pnpm')]
    const nvm=join(home,'.nvm/versions/node')
    if(existsSync(nvm))dirs.push(...readdirSync(nvm).filter(d=>/^v[0-9.]+$/.test(d))
      .sort((a,b)=>b.localeCompare(a,'en',{numeric:true})).map(d=>join(nvm,d,'bin')))
    env.PATH=[env.PATH,...dirs].join(':')
  }
  try{return execFileSync(bin,args,{cwd,env,timeout,encoding:'utf8',maxBuffer:16*1024*1024,stdio:['ignore','pipe','pipe']}).replace(/\n$/,'')}
  catch(e){throw Error(String(e.stderr||e.stdout||e.message).slice(-2000).replace(/(https?:\/\/)[^/\s]+@/g,'$1***@'))}
}
const git=(cwd,...args)=>run(cwd,'git',['--no-pager',...args])
function discover(path){
  if(!existsSync(join(path,'.git'))||git(path,'rev-parse','--show-toplevel')!==path)throw Error('请选择 Git 仓库或工作区根目录')
  const common=realpathSync(git(path,'rev-parse','--path-format=absolute','--git-common-dir'))
  const trees=git(path,'worktree','list','--porcelain','-z').split('\0\0').filter(Boolean).map(block=>{
    const [first,...rows]=block.split('\0')
    const field=k=>rows.find(s=>s.startsWith(k+' '))?.slice(k.length+1)
    return {path:first.slice(9),head:field('HEAD'),branch:field('branch')?.replace(/^refs\/heads\//,''),
      locked:rows.some(s=>/^locked( |$)/.test(s)),bare:rows.includes('bare')}
  })
  if(!trees.some(t=>t.path===path)||trees[0]?.bare)throw Error('此仓库布局不支持工作区管理')
  return {main:trees[0].path,trees,common}
}
function valid(path,common){
  try{return realpathSync(path)===path&&git(path,'rev-parse','--show-toplevel')===path&&
    realpathSync(git(path,'rev-parse','--path-format=absolute','--git-common-dir'))===common}
  catch{return false}
}
export function treeSchema(db){
  db.exec(`CREATE TABLE IF NOT EXISTS managed_trees(path TEXT PRIMARY KEY,gitdir TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS task_trees(session TEXT REFERENCES sessions ON DELETE CASCADE,path TEXT,active INTEGER,PRIMARY KEY(session,path));
    CREATE TABLE IF NOT EXISTS chat_paths(file TEXT PRIMARY KEY REFERENCES sources ON DELETE CASCADE,path TEXT);`)
}
function registered(db,path){
  const row=db.prepare('SELECT gitdir FROM managed_trees WHERE path=?').get(path)
  return row&&row.gitdir===git(path,'rev-parse','--absolute-git-dir')
}
// Only explicitly enrolled checkouts share the primary database.
export function projectFor(path,file){
  if(!statSync(join(path,'.git'),{throwIfNoEntry:false})?.isFile())return path
  let db
  try{
    const {main}=discover(path)
    if(main!==path&&existsSync(file(main))){
      db=new DatabaseSync(file(main),{readOnly:true})
      if(registered(db,path))return main
    }
  }catch{}finally{db?.close()}
  return path
}
export function managedPaths(db,main){
  const paths=[main]
  const rows=db.prepare('SELECT path FROM managed_trees').all()
  if(rows.length){
    const {common,trees}=discover(main)
    for(const {path} of rows)if(trees.some(t=>t.path===path)&&valid(path,common)&&registered(db,path))paths.push(path)
  }
  return paths
}
function status(t){
  const p=t.path
  const rows=git(p,'-c','core.quotePath=false','status','--porcelain=v1','--branch','--untracked-files=normal','--ignore-submodules=none').split('\n')
  const tracking=rows.shift()
  const files=rows.filter(Boolean)
  const dir=git(p,'rev-parse','--absolute-git-dir')
  const pending=['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-merge','rebase-apply','sequencer'].some(k=>
    existsSync(join(dir,k)))
  return {...t,tracking,files:files.slice(0,200),count:files.length,pending}
}
function clean(t){
  if(t.count||t.pending)throw Error('工作区存在变更或未完成的 Git 操作，请先处理')
}
function ready(t){
  if(!t?.managed||!t.available||t.locked||t.pending)throw Error('工作区不可用、未纳管、已锁定或有未完成的 Git 操作')
}
function bind(db,id,path){
  db.exec('BEGIN IMMEDIATE')
  try{
    db.prepare('UPDATE task_trees SET active=0 WHERE session=?').run(id)
    db.prepare('INSERT OR REPLACE INTO task_trees VALUES(?,?,1)').run(id,path)
    db.exec('COMMIT')
  }catch(e){db.exec('ROLLBACK');throw e}
}
function enroll(db,path,file){
  if(existsSync(file(path))){
    const legacy=new DatabaseSync(file(path),{readOnly:true})
    try{
      if(legacy.prepare('SELECT 1 FROM sessions UNION ALL SELECT 1 FROM sources WHERE file LIKE ? LIMIT 1').get('paste:%'))
        throw Error('此目录有独立的任务或手动导入记录，为避免隐藏历史，暂不支持纳管')
    }finally{legacy.close()}
  }
  db.prepare('INSERT OR REPLACE INTO managed_trees VALUES(?,?)').run(path,git(path,'rev-parse','--absolute-git-dir'))
}
function branches(main){
  return git(main,'for-each-ref','--format=%(refname:short)','refs/heads').split('\n').filter(Boolean)
}
function ancestor(path,head,base){
  return git(path,'merge-base',head,base)===head
}
export function worktree(db,workspace,a,file){
  const {main,common,trees}=discover(workspace)
  if(main!==workspace)throw Error('请在主项目中管理工作区 · '+main)
  const describe=t=>{
    const available=valid(t.path,common)
    const managed=t.path===main||!!(available&&registered(db,t.path))
    const tasks=db.prepare('SELECT session,active FROM task_trees WHERE path=?').all(t.path)
    const item={...t,available,managed,tasks}
    return available?status(item):item
  }
  const {op,path,id}=a
  if(op==='route'){
    if(!managedPaths(db,main).includes(path))throw Error('工作区已被移除或未纳管，请重新选择')
    return path
  }
  if(op==='list')return {main,trees:trees.map(describe),branches:branches(main),
    tasks:db.prepare('SELECT id,title FROM sessions WHERE archived=0 ORDER BY updated DESC').all()}
  const row=trees.find(t=>t.path===path)
  if(!row||!valid(path,common))throw Error('工作区已变化，请刷新')
  const t=describe(row)
  if(op==='inspect'){
    const diff=(...flags)=>git(path,'diff','--no-ext-diff','--no-textconv',...flags,'--').slice(0,80000)
    const porcelain=git(path,'-c','core.quotePath=false','status','--porcelain=v1','--untracked-files=all','--ignore-submodules=none').split('\n').filter(Boolean)
    const changes={staged:[],unstaged:[],untracked:[]}
    for(const line of porcelain){
      const x=line[0],y=line[1],raw=line.slice(3)
      if(x==='?'&&y==='?'){changes.untracked.push({file:raw,status:'?'});continue}
      if(x&&x!==' '){
        const arrow=raw.indexOf(' -> ')
        if(arrow>0&&(x==='R'||x==='C'))changes.staged.push({file:raw.slice(arrow+4),oldFile:raw.slice(0,arrow),status:x})
        else changes.staged.push({file:raw,status:x})
      }
      if(y&&y!==' '){
        const arrow=raw.indexOf(' -> ')
        changes.unstaged.push({file:arrow>0?raw.slice(arrow+4):raw,status:y})
      }
    }
    const rawLog=git(path,'log','-30','--format=%H\x1f%h\x1f%ad\x1f%an\x1f%s','--date=short')
    const commits=rawLog?rawLog.split('\n').filter(Boolean).map(line=>{
      const [hash,short,date,author,...rest]=line.split('\x1f')
      return {hash,short,date,author,subject:rest.join('\x1f')}
    }):[]
    return {staged:diff('--cached'),diff:diff(),log:git(path,'log','-15','--format=%h %ad %s','--date=short'),changes,commits}
  }
  if(op==='commitFiles'){
    const commit=a.commit||''
    if(!/^[0-9a-f]{4,40}$/i.test(commit))throw Error('无效的提交哈希')
    const out=git(path,'-c','core.quotePath=false','diff-tree','--no-commit-id','--name-status','-r','--root',commit)
    const files=out?out.split('\n').filter(Boolean).map(line=>{
      const parts=line.split('\t')
      const st=parts[0]||''
      if((st.startsWith('R')||st.startsWith('C'))&&parts.length>=3)return {status:st[0],oldFile:parts[1],file:parts[2]}
      return {status:st[0]||'M',file:parts[1]||''}
    }).filter(f=>f.file):[]
    return {commit,files}
  }
  if(op==='fileDiff'){
    const file=a.file||'',section=a.section||'unstaged',oldFile=a.oldFile||file
    if(!file||isAbsolute(file)||file.split(/[\\/]/).includes('..'))throw Error('无效的文件路径')
    if(oldFile&&(isAbsolute(oldFile)||oldFile.split(/[\\/]/).includes('..')))throw Error('无效的原文件路径')
    const MAX=512*1024
    const readGit=spec=>{
      try{
        const buf=execFileSync('git',['--no-pager','show',spec],{cwd:path,maxBuffer:8*1024*1024,stdio:['ignore','pipe','pipe']})
        const binary=buf.subarray(0,8192).includes(0)
        if(binary)return {text:'',binary:true,truncated:false}
        const truncated=buf.length>MAX
        return {text:buf.subarray(0,MAX).toString('utf8'),binary:false,truncated}
      }catch{return {text:'',binary:false,truncated:false}}
    }
    const readDisk=rel=>{
      try{
        const full=resolve(path,rel)
        if(relative(path,full).startsWith('..'))return {text:'',binary:false,truncated:false}
        const buf=readFileSync(full)
        const binary=buf.subarray(0,8192).includes(0)
        if(binary)return {text:'',binary:true,truncated:false}
        const truncated=buf.length>MAX
        return {text:buf.subarray(0,MAX).toString('utf8'),binary:false,truncated}
      }catch{return {text:'',binary:false,truncated:false}}
    }
    let left,right,originalLabel='',modifiedLabel='',patch=''
    if(section==='staged'){
      left=readGit('HEAD:'+oldFile)
      right=readGit(':'+file)
      originalLabel='HEAD';modifiedLabel='暂存区'
      try{patch=git(path,'diff','--cached','--no-ext-diff','--no-textconv','--',file).slice(0,80000)}catch{}
    }else if(section==='unstaged'){
      left=readGit(':'+file)
      if(!left.text&&!left.binary)left=readGit('HEAD:'+file)
      right=readDisk(file)
      originalLabel='暂存区 / HEAD';modifiedLabel='工作区'
      try{patch=git(path,'diff','--no-ext-diff','--no-textconv','--',file).slice(0,80000)}catch{}
    }else if(section==='untracked'){
      left={text:'',binary:false,truncated:false}
      right=readDisk(file)
      originalLabel='（新文件）';modifiedLabel='工作区'
    }else if(section==='commit'){
      const commit=a.commit||''
      if(!/^[0-9a-f]{4,40}$/i.test(commit))throw Error('无效的提交哈希')
      left=readGit(commit+'^:'+oldFile)
      right=readGit(commit+':'+file)
      originalLabel=commit.slice(0,7)+'^';modifiedLabel=commit.slice(0,7)
      try{patch=git(path,'show','--format=','--no-ext-diff','--no-textconv',commit,'--',file).slice(0,80000)}catch{}
    }else{
      throw Error('无效的差异类型')
    }
    return {
      file,section,
      original:left.text,modified:right.text,
      originalLabel,modifiedLabel,
      binary:left.binary||right.binary,
      truncated:left.truncated||right.truncated,
      patch
    }
  }
  if(op==='openDiffTool'){
    const file=a.file||'',section=a.section||'unstaged',oldFile=a.oldFile||file
    if(!file||isAbsolute(file)||file.split(/[\\/]/).includes('..'))throw Error('无效的文件路径')
    const dir=join(tmpdir(),'ai-session-hub-diff-'+randomUUID().slice(0,8))
    mkdirSync(dir,{recursive:true,mode:0o700})
    const safeName=basename(file).replace(/[^a-zA-Z0-9._-]/g,'_')||'file'
    const readGitBuf=spec=>{try{return execFileSync('git',['--no-pager','show',spec],{cwd:path,maxBuffer:16*1024*1024,stdio:['ignore','pipe','pipe']})}catch{return Buffer.alloc(0)}}
    let leftPath=join(dir,'left-'+safeName),rightPath=join(dir,'right-'+safeName)
    if(section==='staged'){
      writeFileSync(leftPath,readGitBuf('HEAD:'+oldFile))
      writeFileSync(rightPath,readGitBuf(':'+file))
    }else if(section==='unstaged'){
      const idx=readGitBuf(':'+file)
      writeFileSync(leftPath,idx.length?idx:readGitBuf('HEAD:'+file))
      const full=resolve(path,file)
      if(existsSync(full)&&!relative(path,full).startsWith('..'))rightPath=full
      else writeFileSync(rightPath,Buffer.alloc(0))
    }else if(section==='untracked'){
      writeFileSync(leftPath,Buffer.alloc(0))
      const full=resolve(path,file)
      if(existsSync(full)&&!relative(path,full).startsWith('..'))rightPath=full
      else writeFileSync(rightPath,Buffer.alloc(0))
    }else if(section==='commit'){
      const commit=a.commit||''
      if(!/^[0-9a-f]{4,40}$/i.test(commit))throw Error('无效的提交哈希')
      writeFileSync(leftPath,readGitBuf(commit+'^:'+oldFile))
      writeFileSync(rightPath,readGitBuf(commit+':'+file))
    }else{
      throw Error('无效的差异类型')
    }
    const candidates=process.platform==='darwin'
      ? [
          {bin:'/Applications/Cursor.app/Contents/Resources/app/bin/cursor',args:['--diff',leftPath,rightPath],name:'Cursor'},
          {bin:'/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code',args:['--diff',leftPath,rightPath],name:'VS Code'},
          {bin:'cursor',args:['--diff',leftPath,rightPath],name:'Cursor'},
          {bin:'code',args:['--diff',leftPath,rightPath],name:'VS Code'},
          {bin:'/usr/bin/opendiff',args:[leftPath,rightPath],name:'FileMerge'},
        ]
      : [
          {bin:'cursor',args:['--diff',leftPath,rightPath],name:'Cursor'},
          {bin:'code',args:['--diff',leftPath,rightPath],name:'VS Code'},
        ]
    for(const tool of candidates){
      if(tool.bin.includes('/')&&!existsSync(tool.bin))continue
      try{
        const child=spawn(tool.bin,tool.args,{cwd:path,detached:true,stdio:'ignore'})
        child.on('error',()=>{})
        child.unref()
        return `已使用 ${tool.name} 打开差异对比`
      }catch{}
    }
    throw Error('未找到本地差异查看工具（Cursor / VS Code / FileMerge），请安装后重试')
  }
  if(!a.confirmed||a.head!==t.head||a.branch!==(t.branch||''))throw Error('请刷新并确认工作区与分支')
  if(id&&!db.prepare('SELECT 1 FROM sessions WHERE id=? AND archived=0').get(id))throw Error('请先选择进行中的任务')
  if(op==='adopt'){
    if(t.managed||t.locked)throw Error('工作区已纳管或已锁定')
    enroll(db,path,file)
    return '已纳管工作区'
  }
  ready(t)
  if(op==='bind'){
    let taskId=id
    if(a.title?.trim()){
      if(taskId)throw Error('请选择已有任务或填写新任务名称，二选一')
      taskId=randomUUID()
      db.prepare('INSERT INTO sessions(id,title,updated) VALUES(?,?,?)').run(taskId,a.title.trim(),Date.now())
    }
    if(!taskId||!db.prepare('SELECT 1 FROM sessions WHERE id=? AND archived=0').get(taskId))throw Error('请选择进行中的任务或同时创建新任务')
    bind(db,taskId,path);return '已关联任务并设为默认工作区'
  }
  if(op==='unbind'&&id){db.prepare('DELETE FROM task_trees WHERE session=? AND path=?').run(id,path);return '已解除绑定'}
  if(op==='create'){
    if(a.title!==undefined&&!a.title.trim())throw Error('请输入任务标题')
    const name=a.name?.trim()
    if(!name||name.startsWith('-')||git(main,'check-ref-format','--branch',name)!==name)throw Error('请输入有效的新分支名')
    if(!branches(main).includes(a.base))throw Error('请选择本地基础分支')
    const dest=join(dirname(main),basename(main)+'-worktrees',name.replaceAll('/','-'))
    if(existsSync(dest)||existsSync(file(dest))||realpathSync(dirname(main))!==dirname(main)||
       (existsSync(dirname(dest))&&realpathSync(dirname(dest))!==dirname(dest)))throw Error('目标目录已存在或不安全')
    git(main,'worktree','add','-b',name,'--',dest,'refs/heads/'+a.base)
    enroll(db,dest,file)
    let task=id
    if(a.title?.trim()){
      task=randomUUID()
      db.prepare('INSERT INTO sessions(id,title,updated) VALUES(?,?,?)').run(task,a.title.trim(),Date.now())
    }
    if(task)bind(db,task,dest)
    return '已创建 '+dest
  }
  if(op==='copyEnv'&&path!==main){
    const src=join(main,'.env'),dest=join(path,'.env')
    if(!lstatSync(src).isFile()||git(path,'check-ignore','--','.env')!=='.env')throw Error('仅支持复制被 Git 忽略的普通 .env 文件')
    copyFileSync(src,dest,constants.COPYFILE_EXCL)
    chmodSync(dest,0o600)
    return '已复制 .env'
  }
  if(['install','script'].includes(op)){
    const pkg=JSON.parse(readFileSync(join(path,'package.json'),'utf8'))
    const bin=existsSync(join(path,'pnpm-lock.yaml'))?'pnpm':existsSync(join(path,'yarn.lock'))?'yarn':'npm'
    if(op==='script'&&(!/^[\w][\w:.-]*$/.test(a.name||'')||!Object.hasOwn(pkg.scripts||{},a.name)))throw Error('请指定 package.json 中已有的脚本名')
    return run(path,bin,op==='install'?['install']:['run',a.name],300000).slice(-3000)||'执行成功'
  }
  if(op==='commit'&&t.branch&&a.message?.trim())return git(path,'commit','-m',a.message.trim())
  if(op==='stage'&&a.name&&!isAbsolute(a.name)&&!relative(path,resolve(path,a.name)).startsWith('..'))
    return git(path,'--literal-pathspecs','add','--',a.name)||'已暂存'
  if(op==='pull'&&t.branch){
    clean(t)
    git(path,'fetch','origin','refs/heads/'+t.branch)
    return git(path,'merge','--ff-only','--no-overwrite-ignore','FETCH_HEAD')
  }
  if(op==='push'&&t.branch)return git(path,'push','--set-upstream','origin','refs/heads/'+t.branch)||'已推送至 origin'
  if(op==='remove'){
    if(path===main||!t.branch||a.name!==t.branch)throw Error('无法清理主工作区、分离 HEAD 或未确认分支')
    clean(t)
    if(!ancestor(main,t.head,trees[0].head))throw Error('分支尚未合入主工作区当前提交，保留工作区')
    if(git(path,'status','--porcelain','--ignored','--untracked-files=normal','--ignore-submodules=none')||
       git(path,'ls-files','-v').split('\n').some(s=>/^[Sa-z] /.test(s)))
      throw Error('存在忽略文件或稀疏检出，请先检查并自行移走本地文件')
    git(main,'worktree','remove','--',path)
    db.prepare('DELETE FROM task_trees WHERE path=?').run(path)
    db.prepare('DELETE FROM managed_trees WHERE path=?').run(path)
    return '已清理目录，保留分支、任务和聊天'
  }
  if(op==='deleteBranch'&&path===main&&a.name&&branches(main).includes(a.name)){
    if(trees.some(x=>x.branch===a.name)||!ancestor(main,git(main,'rev-parse','refs/heads/'+a.name),t.head))throw Error('分支仍在使用或尚未合并')
    return git(main,'branch','-d','--',a.name)
  }
  if(['check','merge'].includes(op)){
    if(!t.branch)throw Error('请先在有效分支上执行合并')
    const other=trees.find(x=>x.path===a.to&&x.path!==path&&x.branch===a.toBranch)
    if(other){
      if(other.head!==a.toHead||!other.branch)throw Error('请选择另一条有效目标分支并刷新')
      const dest=describe(other)
      ready(dest)
      clean(t);clean(dest)
      git(main,'merge-tree','--write-tree',dest.head,t.head)
      if(op==='check')return '未发现合并冲突'
      return git(dest.path,'merge','--no-edit','--no-overwrite-ignore',t.head)
    }
    const targetBranch=a.toBranch
    if(!targetBranch||targetBranch===t.branch||!branches(main).includes(targetBranch))
      throw Error('请选择另一条有效目标分支并刷新')
    if(trees.some(x=>x.branch===targetBranch))
      throw Error('目标分支已在其他工作区检出，请刷新后选择对应工作区')
    const targetHead=git(main,'rev-parse','refs/heads/'+targetBranch)
    clean(t)
    git(main,'merge-tree','--write-tree',targetHead,t.head)
    if(op==='check')return `未发现合并冲突（目标分支：${targetBranch}）`
    const mainTree=describe(trees[0])
    ready(mainTree);clean(mainTree)
    const prevRef=mainTree.branch||mainTree.head
    git(main,'checkout',targetBranch)
    try{
      const out=git(main,'merge','--no-edit','--no-overwrite-ignore',t.head)
      return `${out||'合并完成'}\n（已合并至分支 ${targetBranch}，主仓库已切回 ${prevRef}）`
    }finally{
      git(main,'checkout',prevRef)
    }
  }
  throw Error('操作参数无效，请检查分支、任务或输入内容')
}
