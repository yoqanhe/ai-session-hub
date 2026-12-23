set -eu
cd "$(dirname "$0")/.."
base=$(mktemp -d)
trap 'rm -rf "$base"' EXIT
app="$base/Smoke.app"
cp -R "dist/AI Session Hub.app" "$app"
export HUB_HOME="$base/db" CODEX_HOME="$base/codex" HUB_CURSOR_ROOT="$base/projects"
export HUB_TEST_WORKSPACE="$base"
canonical=$(cd "$base" && pwd -P)
git -C "$base" init -q -b main
git -C "$base" -c user.name=Hub -c user.email=hub@example.invalid commit --allow-empty -qm init
folder="$HUB_CURSOR_ROOT/$(echo "${canonical#/}" | tr / -)/agent-transcripts"
mkdir -p "$folder"
for n in {1..11}; do
  echo "{\"role\":\"user\",\"message\":{\"content\":\"Preview $n\"}}" >> "$folder/example.jsonl"
done
cat >> "$folder/example.jsonl" <<'MSG'
{"role":"assistant","message":{"content":"## Preview 12\n\n**加粗** [示例](https://example.com) [危险](javascript:alert)\n\n- [x] 完成\n\n|标题|值|\n|---|---|\n|数字|1|\n\n```js\nconst a = 2 < 3\n```\n\n<img src=x onerror=alert(1)>"}}
MSG
sed 's/var workspace = UserDefaults.*/var workspace = ProcessInfo.processInfo.environment["HUB_TEST_WORKSPACE"]!/' desktop/main.swift > "$base/main.swift"
sed -i '' -e '/^app.run()/d' -e 's/width:1080,height:720/width:840,height:560/' "$base/main.swift"
sed -i '' 's/let preferences = UserDefaults.standard/let preferences = UserDefaults(suiteName:"local.hubtest."+URL(fileURLWithPath:ProcessInfo.processInfo.environment["HUB_TEST_WORKSPACE"]!).lastPathComponent)!/' "$base/main.swift"
cat >> "$base/main.swift" <<'SWIFT'
let task = UUID().uuidString.lowercased()
let path = "/tmp/测试 A+B & #100%"
for client in ["claude","deepseek","qoder","trae"] {
    let id = client == "deepseek" ? "session-"+task : task
    var args = ["client":client,"mode":"full","task":task,"title":"测试 & + ' $HOME"]
    let new = Handoff(args,workspace:path)!
    precondition(new.command.contains("--full"))
    if client == "deepseek" {
        precondition(new.terminalScript().contains("vared") && !new.terminalScript().contains("--session-id"))
    } else {
        let query = URLComponents(url:new.link,resolvingAgainstBaseURL:false)!.queryItems!
        precondition(query.contains { $0.value == (client == "trae" ? Handoff.encode(new.command) : new.command) })
    }
    args["native"] = client+":"+id
    let old = Handoff(args,workspace:path)!
    precondition(old.sessionID == id)
    if client == "trae" { precondition(old.link.absoluteString.contains("id="+id)) }
    else { precondition(old.terminalScript().contains(id) && !old.terminalScript().contains("session_resume")) }
    for invalid in ["other:"+id, client+":paste-"+id, client+":x;echo"] {
        args["native"] = invalid
        precondition(Handoff(args,workspace:path) == nil)
    }
}
for client in ["cursor","codex"] {
    let native = UUID().uuidString.lowercased()
    let existing = Handoff(["client":client,"mode":"default","task":task,"native":client+":"+native],workspace:path)!
    if client == "codex" {
        precondition(existing.link.absoluteString=="codex://threads/"+native)
    } else {
        precondition(existing.link.host=="local-ai-session-hub.session-hub" && existing.link.path=="/open")
        precondition(existing.link.query!.contains("id="+native))
    }
    precondition(!existing.link.absoluteString.contains("resume"))
    precondition(Handoff(["client":client,"mode":"default","task":task,"native":"other:"+native],workspace:path)==nil)
    for mode in ["lite","default","full"] {
        let handoff = Handoff(["client":client,"mode":mode,"task":task],workspace:path)!
        let named = Handoff(["client":client,"mode":mode,"task":task,"title":"首页适配 & 搜索+排序\n第二行"],workspace:path)!
        let topic = "任务主题：「首页适配 & 搜索+排序」"
        precondition(named.command == (client=="cursor" ? handoff.command+"\n"+topic : topic+"\n"+handoff.command))
        let url = URLComponents(url:handoff.link,resolvingAgainstBaseURL:false)!
        let items = Dictionary(uniqueKeysWithValues:url.queryItems!.map { ($0.name,$0.value!) })
        let cursor = client == "cursor"
        let expected = (cursor ? "/session" : "$session") + " resume " + task + (mode == "default" ? "" : " --" + mode)
        precondition(items[cursor ? "text":"prompt"] == expected)
        precondition(items[cursor ? "workspace":"path"] == (cursor ? "测试 A+B & #100%" : path))
        precondition(url.scheme == client && url.host == (cursor ? "anysphere.cursor-deeplink":"new"))
        precondition(!handoff.link.absoluteString.contains("+"))
    }
}
DispatchQueue.main.asyncAfter(deadline:.now()+210) { exit(1) }
var lastStep = ""
Timer.scheduledTimer(withTimeInterval:0.3,repeats:true) { _ in
    hub.web.evaluateJavaScript("window.testStep || 'loading'") { value,_ in
        if let step = value as? String, step != lastStep {
            lastStep = step
            print(step)
            fflush(stdout)
        }
    }
    hub.web.evaluateJavaScript("document.title") { value,_ in
        if let title = value as? String, !title.isEmpty {
            hub.preferences.synchronize()
            print(title)
            exit(title == "OK" ? 0 : 1)
        }
    }
}
app.run()
SWIFT
cat >> "$app/Contents/Resources/index.html" <<'HTML'
<script>
(async()=>{
  window.testStep="startup"
  async function wait(){
    window.testStep=new Error().stack.split("\n").slice(2,4).join(" ").replaceAll(/file:.*?html:/g,"")
    await Promise.resolve()
    await Promise.resolve()
    while($('controls').disabled)await new Promise(r=>setTimeout(r,50))
    if($('error').textContent)throw Error($('error').textContent)
  }
  await wait()
  const current=()=>document.documentElement.dataset.theme
  async function setTheme(value){
    $('themeButton').click()
    if($('themeOptions').hidden)throw Error('theme menu')
    $('themeOptions').querySelector('[value='+value+']').click()
    for(let n=0;n<100&&current()!==value;n++)await new Promise(resolve=>setTimeout(resolve,20))
    if(current()!==value||!$('themeOptions').hidden)throw Error('theme switch')
    return getComputedStyle(document.body).backgroundColor
  }
  if(current()==='dark'){
    if(!detail.querySelector('h3') || !$('themeOptions').querySelector('[value=dark][aria-pressed=true]'))throw Error('theme restore')
    await setTheme('system')
    document.title='OK'
    return
  }
  if(current()!=='system')throw Error('theme default')
  const light=await setTheme('light')
  if(light===await setTheme('dark'))throw Error('theme colors')
  await setTheme('system')
  for(const provider of ['cursor','codex','claude','qoder']){
    const toggle=$(provider)
    if(toggle.disabled || !toggle.title.startsWith(project+'/'))throw Error('Unexpected hook path '+toggle.title)
    for(const enabled of ['true','false']){
      toggle.click()
      await wait()
      if(toggle.getAttribute('aria-checked')!==enabled)throw Error(provider+' switch')
      $('checkHooks').click()
      await wait()
      if(toggle.getAttribute('aria-checked')!==enabled)throw Error(provider+' persistence')
    }
  }
  $('manual').click()
  if($('guide').hidden || !$('guide').querySelector('pre'))throw Error('guide')
  $('environment').click()
  await wait()
  const setupButton=text=>[...$('setup').querySelectorAll('button')].find(b=>b.textContent===text)
  if($('setup').querySelectorAll('.component').length!==6)throw Error('setup status')
  setupButton('一键安装').click()
  await wait()
  if($('setup').querySelectorAll('.component .on').length!==6)throw Error('install')
  setupButton('全部卸载').click()
  await wait()
  setupButton('确认卸载').click()
  await wait()
  if($('setup').querySelectorAll('.component .on').length)throw Error('uninstall')
  $('back').click()
  $('create').elements[0].value='桌面测试'
  $('create').querySelector('button').click()
  await wait()
  $('trees').click()
  await wait()
  if(!$('treesPane').querySelector('.treeCard')||$('treesPane').hidden)throw Error('workspace discovery')
  $('treesPane').querySelector('.treeTop .primary').click()
  if(!document.querySelector('.treeDialog .treeField input'))throw Error('workspace form')
  document.querySelector('.treeDialog > .row:last-child button').click()
  if(document.querySelector('.treeDialog'))throw Error('workspace cancel')
  Array.from($('treesPane').querySelectorAll('.treeCard button')).find(el=>el.textContent.includes('关联任务'))?.click()
  if(!document.querySelector('.treeDialog .treeSelectBtn'))throw Error('bind task select')
  document.querySelector('.treeDialog > .row:last-child button').click()
  if(document.querySelector('.treeDialog'))throw Error('bind task cancel')
  $('back').click()
  await wait()
  detail.querySelector('#editor textarea').value='保存验证'
  $('sync').click()
  await wait()
  detail.querySelector('#editor textarea').value='保存验证'
  const findButton=label=>[...detail.querySelectorAll('button')].find(el=>el.textContent===label)
  $('chatList').querySelector('form input').value='preview'
  if(document.querySelector('select,option,details,summary,input[type]:not([type=text])'))throw Error('native control')
  for(const control of document.querySelectorAll('input,textarea,button')){
    if(getComputedStyle(control).webkitAppearance!=='none')throw Error('native appearance')
  }
  detail.querySelector('.disclosure').click()
  detail.querySelector('#editor [value=cursor]').click()
  if(detail.querySelector('#editor [aria-checked=true]').value!=='cursor')throw Error('agent')
  $('chatList').querySelector('form [value=codex]').click()
  await wait()
  if($('chatList').querySelector('article'))throw Error('filter')
  $('chatList').querySelector('form [value=cursor]').click()
  await wait()
  for(const el of document.querySelectorAll('header,aside,section,#chatList form,.actions')){
    if(el.scrollWidth>el.clientWidth+1)throw Error('overflow '+el.tagName)
  }
  findButton('预览聊天').click()
  await wait()
  if(!detail.querySelector('.preview').textContent.includes('Preview 12'))throw Error('preview')
  function verifyMarkdown(selector){
    const md=detail.querySelector(selector+' .assistant .markdown')
    for(const tag of ['h2','strong','ul','table td','pre code','a'])if(!md?.querySelector(tag))throw Error('markdown '+tag)
    if(md.querySelector('img,script,input')||md.querySelectorAll('a').length!==1||!md.textContent.includes('2 < 3'))throw Error('unsafe markdown')
  }
  verifyMarkdown('.preview')
  findButton('更早 10 条').click()
  await wait()
  if(detail.querySelectorAll('.preview .bubble').length!==2)throw Error('preview page')
  findButton('关联到当前任务').click()
  await wait()
  const fold=$('linked').querySelector('article .fold')
  const listFold=$('linked').querySelector('h3 .fold')
  if(!$('linkedMessages0').hidden)throw Error('initial collapse')
  fold.click()
  verifyMarkdown('#linked')
  findButton('生成跨工具交接内容').click()
  await wait()
  if(!$('portable').querySelector('textarea').value.includes('Preview 12'))throw Error('portable')
  findButton('粘贴导入').click()
  await wait()
  const importer=$('chatList').querySelector('.importer')
  importer.querySelector('input').value='外部工具'
  importer.querySelector('textarea').value='外部交接正文'
  findButton('导入到项目').click()
  await wait()
  if(!$('chatList').querySelector('article .badge').textContent.includes('DeepSeek'))throw Error('imported source')
  findButton('重置').click()
  await wait()
  listFold.click()
  if(!$('linkedItems').hidden)throw Error('collapse linked list')
  listFold.click()
  if($('linkedItems').hidden || $('linkedMessages0').hidden)throw Error('restore expanded chat')
  fold.click()
  if(!$('linkedMessages0').hidden)throw Error('collapse chat')
  // Replay WebKit's hover cascade without moving the user's mouse.
  const probe=document.createElement('style')
  const css=document.querySelector('style').textContent.replaceAll(':hover','.testHover')
  document.head.append(probe)
  const primary=detail.querySelector('.launch .primary')
  for(const dark of [true,false]){
    probe.textContent=css.replace('@media(prefers-color-scheme:dark)',dark?'@media all':'@media not all')+'button{transition:none}'
    const before=getComputedStyle(primary).backgroundColor
    primary.classList.add('testHover')
    const style=getComputedStyle(primary)
    if(style.backgroundColor!==before || style.color===before || style.opacity!=='0.88')throw Error('primary hover '+dark+' '+style.backgroundColor+' '+style.opacity)
    primary.classList.remove('testHover')
  }
  probe.remove()
  if(handoffTitle('测试对话',[{title:'Resume session'},{title:'首页适配'}])!=='首页适配')throw Error('generic title')
  if(handoffTitle('搜索排序',[{title:'首页适配'}])!=='搜索排序')throw Error('task title')
  findButton('重命名').click()
  const draft=detail.querySelector('.renameTask input')
  draft.value='取消修改'
  draft.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))
  if(detail.querySelector('h2').textContent!=='桌面测试')throw Error('cancel rename')
  findButton('重命名').click()
  const titleField=detail.querySelector('.renameTask input')
  titleField.value='   '
  titleField.dispatchEvent(new Event('input'))
  if(!detail.querySelector('.renameTask .primary').disabled)throw Error('blank title')
  titleField.value='  首页无障碍优化  '
  titleField.dispatchEvent(new Event('input'))
  detail.querySelector('.renameTask .primary').click()
  await wait()
  if($('tasks').querySelector('.selected b').textContent!=='首页无障碍优化'||detail.querySelector('#editor textarea').value!=='保存验证'||!$('linkedItems'))throw Error('rename')
  // Keep the periodic snapshot request out of the mock launch recorder.
  checkingChats=true
  const originalCall=call
  const requests=[]
  call=async(action,args)=>action==='codexTarget'?{chats:linkedChats}:requests.push({action,...args})
  const originalChats=linkedChats
  const initialFolder=taskFolder
  taskFolder=projectRoot+'-worktrees/demo'
  await continueTask('codex','new')
  const launchRequest=requests.pop(), routeRequest=requests.pop()
  if(launchRequest.folder!==taskFolder||routeRequest.op!=='route'||routeRequest.path!==taskFolder)throw Error('worktree handoff')
  taskFolder=initialFolder
  if(document.querySelector('.toolStrip').value!=='cursor')throw Error('linked tool priority')
  const clients=['codex','cursor','claude','deepseek','qoder','trae']
  const mockChats=clients.flatMap(client=>[1,3,2].map(activity=>({
    activity,native:client+':'+activity,title:client+' '+activity,messages:[]
  })))
  renderLinked([mockChats[0],mockChats[3]])
  const directions=[...document.querySelectorAll('.resumeHere')].map(b=>b.textContent)
  if(directions.join('|')!=='从 Cursor 同步到 Codex|从 Codex 同步到 Cursor')throw Error('sync direction')
  renderLinked(mockChats)
  if(!document.querySelector('.resumeHere').textContent.includes('6 个工具'))throw Error('multi-source direction')
  const autoSwitch=()=>$('linked').querySelector('.syncControl .switch')
  if(autoSwitch().getAttribute('aria-checked')!=='false')throw Error('context default')
  autoSwitch().click()
  if(!document.querySelector('.taskDialog .primary')||requests.length)throw Error('context consent')
  document.querySelector('.taskDialog button').click()
  if(requests.length||autoSwitch().getAttribute('aria-checked')!=='false')throw Error('context cancelled')
  const recording=call
  call=async(action,args)=>{
    if(action==='hooks')return {installed:true}
    if(action==='resumePreview')return {members:mockChats.map(c=>c.native),tokens:250,limit:4096,summary:true,sources:[{title:'example',native:'cursor:1',count:4}]}
    requests.push({action,...args})
    if(action==='context')return {routes:args.action==='on'?[{target:'cursor:1'}]:[],once:[]}
  }
  autoSwitch().click()
  document.querySelector('.taskDialog .primary').click()
  await wait()
  const grant=requests.pop()
  if(!grant.confirmed||grant.action!=='on'||autoSwitch().getAttribute('aria-checked')!=='true')throw Error('grant')
  autoSwitch().click()
  await wait()
  if(requests.pop().action!=='off')throw Error('revoke')
  $('linked').querySelector('.resumeHere').click()
  document.querySelector('.taskDialog [value=full]').click()
  await wait()
  if(document.querySelector('.syncDialog h2').textContent!=='从 6 个工具同步到 Codex'||!document.querySelector('.syncDialog').textContent.includes('目标会话 · Codex'))throw Error('preview direction')
  if(!document.querySelector('.resumePreview').textContent.includes('4 条消息'))throw Error('context preview')
  document.querySelector('.taskDialog .primary').click()
  await wait()
  const opened=requests.pop(), once=requests.pop()
  if(once.mode!=='full'||once.action!=='once'||!once.confirmed||once.native!=='codex:1'||opened.native!==once.native)throw Error('manual resume')
  if(once.filter.sources.length!==17||once.filter.sources.some(c=>c.limit!==5))throw Error('default source selection')
  if(document.querySelectorAll('.customSync').length!==1||!document.querySelector('#linked h3 .customSync'))throw Error('shared sync entry')
  document.querySelector('.customSync').click()
  const dialog=document.querySelector('.syncDialog')
  const top=dialog.getBoundingClientRect().top
  const [from,to]=dialog.querySelectorAll('.pairOptions')
  from.querySelector('[data-native="codex:2"]').click()
  to.querySelector('[data-native="cursor:3"]').click()
  dialog.querySelector('.syncPair>button').click()
  if(from.querySelector('[aria-pressed=true]').dataset.native!=='cursor:3')throw Error('reverse direction')
  dialog.querySelector('.syncPair>button').click()
  dialog.querySelector('[value=turns]').click()
  const amount=dialog.querySelector('.syncQuantity input')
  amount.value='2'
  amount.dispatchEvent(new Event('input'))
  await wait()
  if(Math.abs(top-dialog.getBoundingClientRect().top)>1)throw Error('sync dialog moved')
  dialog.querySelector('.primary').click()
  await wait()
  const dest=requests.pop(), custom=requests.pop()
  if(dest.native!=='cursor:3'||custom.filter.summary||custom.filter.unit!=='turns'||custom.filter.sources.length!==1||custom.filter.sources[0].native!=='codex:2'||custom.filter.sources[0].limit!==2)throw Error('custom sync')
  call=recording
  for(const [index,client] of clients.entries()){
    document.querySelectorAll('.toolStrip button')[index].click()
    const group=()=>document.querySelector('.destination')
    if(document.querySelectorAll('.destination').length!==1||document.querySelector('.toolStrip').value!==client)throw Error('switch tool')
    const click=async el=>{el.click();await wait()}
    await click(group().querySelector('.targetActions button'))
    if(requests.pop().native!==client+':3')throw Error('default destination')
    await click(group().querySelector('.ghost'))
    await click(group().querySelector('.picker button:last-child'))
    await click(group().querySelector('.targetActions button'))
    if(requests.pop().native!==client+':1')throw Error('manual selection')
    await click(group().querySelector('.targetActions button:nth-child(2)'))
    if(requests.pop().native)throw Error('new reused chat')
    await click(group().querySelector('.ghost'))
    await click(group().querySelector('.picker button'))
    await click(group().querySelector('.targetActions button'))
    if(requests.pop().native!==client+':3')throw Error('automatic selection')
  }
  renderLinked(originalChats)
  for(const mode of ['lite','full','default']){
    detail.querySelector('.handoff [value='+mode+']').click()
    for(const tool of ['codex','cursor']){
      detail.querySelector('.toolStrip [value='+tool+']').click()
      for(const b of detail.querySelectorAll('.targetActions button')){
        b.click()
        await wait()
      }
    }
    $('linked').querySelector('.crossClient').click()
    await wait()
    const actual=requests.splice(0)
    if(actual[0].native||actual[2].native!==originalChats[0].native||actual[3].native||actual.some(r=>r.title!=='首页无障碍优化'||r.task!==selected||r.mode!==mode) ||
       actual.map(r=>r.client+':'+r.action).join(',')!=='codex:continueTask,codex:copyCommand,cursor:continueTask,cursor:continueTask,cursor:copyCommand,codex:continueTask')throw Error('handoff actions')
  }
  call=originalCall
  checkingChats=false
  if(detail.querySelector('.launch').scrollWidth>detail.querySelector('.launch').clientWidth)throw Error('launch overflow')
  $('linked').querySelector('.ghost').click()
  await wait()
  if(!findButton('关联到当前任务')||detail.querySelector('#editor textarea').value!=='保存验证')throw Error('unbind')
  detail.querySelector('#editor .primary').click()
  await wait()
  if(detail.querySelector('p').textContent!=='保存验证')throw Error('checkpoint')
  findButton('归档').click()
  await wait()
  $('archive').click()
  await wait()
  if(detail.querySelector('h2').textContent!=='首页无障碍优化')throw Error('archive')
  const context=()=>$('tasks').querySelector('.task').dispatchEvent(new MouseEvent('contextmenu',{clientX:75,clientY:180,bubbles:true}))
  context()
  const menuLabels=[...document.querySelectorAll('.taskMenu button')].map(b=>b.textContent)
  if(menuLabels.join(',')!=='重命名,复制任务 ID,恢复,删除任务')throw Error('menu')
  document.querySelector('.taskMenu .danger').click()
  document.querySelector('.taskDialog button').click()
  if(!$('tasks').querySelector('.task'))throw Error('cancel delete')
  context()
  document.querySelector('.taskMenu .danger').click()
  document.querySelector('.taskDialog .destructive').click()
  await wait()
  if($('tasks').querySelector('.task'))throw Error('delete')
  if(document.body.scrollWidth>innerWidth || document.querySelector('section').scrollWidth>document.querySelector('section').clientWidth)throw Error('horizontal overflow')
  if(document.querySelector('.brand img').naturalWidth!==256)throw Error('app icon')
  $('projectButton').click()
  if(!document.querySelector('#choose svg').getBBox().width)throw Error('icon sprite')
  $('projectButton').click()
  if(!getComputedStyle(document.body).getPropertyValue('--color-text-primary'))throw Error('theme')
  await setTheme('dark')
  document.title='OK'
})().catch(e=>document.title=String(e))
</script>
HTML
swiftc desktop/Handoff.swift -module-cache-path "$TMPDIR/hub-modules" "$base/main.swift" -o "$app/Contents/MacOS/SessionHub"
codesign --force --sign - "$app"
HOME="$base" "$app/Contents/MacOS/SessionHub"
HOME="$base" "$app/Contents/MacOS/SessionHub"
