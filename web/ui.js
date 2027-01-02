import {panelSizes} from './panel-sizes.js'
import {lineQuestions} from './line-questions.js'
import {withApprovalFeedback,reviewOptions,remainingReviewItems} from './approval.js'
import {splitFor,splitAnswer} from './explain.js'
import {commitPanel} from './commit.js'
import {projectPanel} from './launch.js'
import {gitPanel} from './branches.js'
import {codeRenderer} from './diff.js'
import {tr,language,readLanguage,languagePicker,locale,setLanguage,translatedError,groupTitle,diffHeading} from './i18n.js'
import {createScreenshots,outdated,hasVisualChanges} from './screenshots.js'
import {terrain} from './terrain.js'
import {pickPull,pullInfo} from './pulls.js'
import {createClaudeLogin} from './login.js'
import {createDesk,impactChains} from './desk.js'
import {createCodeView} from './code.js'
import {createExplanations,explanationTarget} from './explain.js'
import {buildTree,revealPath,fileChoice,renderTree,folderSelection} from './tree.js'
import {createRefresh,selectionAfterRefresh,recoverableDraft} from './refresh.js'
import {fileLabel,fileSuffix,oneSided,filtered,moveIndex,groupRefs,draftId,emphasize,bindDrafts,codeRange,pickPreview} from './review.js'
import {projectList} from './sessions.js'
import {mergePage,renderConversation,chatMarkup} from './conversation.js'
const $=q=>document.querySelector(q)
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const icon=n=>`<i data-lucide="${n}" aria-hidden="true"></i>`
const btn=(a,t,cls='',label='',disabled=false)=>`<button type="button" class="${cls}" data-act="${esc(a)}" ${label?'aria-label="'+esc(label)+'" title="'+esc(label)+'"':''} ${disabled?'disabled':''}>${t}</button>`
const ico=(a,n,t,cls='')=>btn(a,icon(n),'icon '+cls,t)
const fmt=n=>n.toLocaleString(locale())
const num=n=>String(n).padStart(2,'0')
const short=p=>p.split(/[\\/]/).pop()
const tally=(a,d)=>`<span class="add">+${fmt(a)}</span><span class="del">−${fmt(d)}</span>`
const name=p=>p==='codex'?'Codex':'Claude Code'
const iconize=()=>window.lucide.createIcons()
let activeFolder,previousTab
let treeMode=localStorage.queueMode!=='groups',preferredFile='',treeCache
const collapsed=new Set(),searchCollapsed=new Set()
const folded=()=>filter.trim()?searchCollapsed:collapsed
function treeData(){
  if(treeCache?.doc!==doc||treeCache.filter!==filter||treeCache.onlyOpen!==onlyOpen){
    treeCache={doc,filter,onlyOpen,tree:buildTree(doc,filtered(doc.groups,filter,onlyOpen),onlyOpen,filter)}
  }
  return treeCache.tree
}
const visible=()=>treeMode?treeData().order:filtered(doc.groups,filter,onlyOpen)
function currentPath(){
  const paths=treeData().paths.get(at)||[]
  return paths.includes(preferredFile)?preferredFile:paths[0]
}
function setCurrentFile(path){
  if(preferredFile===path)return
  preferredFile=path
  describe()
  if(treeMode&&$('#items')){
    revealPath(folded(),currentPath())
    items()
    $('#items .active')?.scrollIntoView({block:'nearest'})
  }
}
const selected=()=>doc?.groups[at]
const draftKey=()=>draftId(doc,provider,selected(),scope)
const fileChunks=g=>doc.files.flatMap(f=>f.hunks.filter(h=>g.ids.includes(h.id)).map(h=>({...h,path:f.path,oldPath:f.oldPath,status:f.status})))
const storage=localStorage
let config,doc,at=0,tab='code',node=0,provider=storage.provider||'codex',edit=false,history=false,job='',toast,filter='',onlyOpen=false,impactPending=''
const skippedItems=new Set()
const sizes=panelSizes($('#shell'))
let mode=storage.theme||'light',scope=null,guided=false
const refs=new Map(),drafts=new Map()
const setTheme=()=>document.documentElement.dataset.theme=mode
const busyText=()=>job?'<span class="running" role="status">'+icon('loader-circle')+esc(job)+'…</span>':''
const brand='<div class="brand"><img src="/icon.svg" width="32" height="32" alt="">Trace</div>'
const settings=()=>languagePicker(icon)+ico('keys','keyboard',tr('Sneltoetsen (?)'))+ico('theme',mode==='dark'?'sun':'moon',mode==='dark'?tr('Licht thema'):tr('Donker thema'))
const count=(n,one,many)=>fmt(n)+' '+(n===1?one:many)
const files=n=>count(n,tr('bestand'),tr('bestanden'))
const blocks=n=>count(n,tr('blok'),tr('blokken'))
let symbolIndex=0,awaiting=null
const returnFocus=a=>{if(a)document.querySelector('[data-act="'+CSS.escape(a)+'"]')?.focus({preventScroll:true})}

setTheme()
const pending=new Map()
let sequence=0
const hasDraft=()=>[...drafts.values()].some(value=>value.trim())||!!$('#dialog[open] textarea')?.value.trim()
let rememberedFocus,descriptionQueued=false
const workspace=parent.traceWorkspace.connect(window,receive,{
  busy:()=>!!job||login.open,
  hasDraft,
  hide(){
    rememberedFocus=document.activeElement
    codeView.screen(false)
  },
  show(){
    syncLanguage()
    if(rememberedFocus?.isConnected)rememberedFocus.focus({preventScroll:true})
    refresh.poll(true)
    if(!conversation.loading)loadConversation()
  },
  theme(value){mode=value;setTheme();topbar()}
})
function describe(){
  if(descriptionQueued||!doc)return
  descriptionQueued=true
  queueMicrotask(()=>{
    descriptionQueued=false
    const groups=doc.groups.filter(g=>!g.blocked),done=groups.filter(g=>g.done).length
    workspace.describe({root:doc.pull?.url||doc.root,base:doc.base,branch:doc.branch,provider,mode:doc.scope?.mode||'auto',
      path:preferredFile,group:selected()?.id,section:tab,session:doc.sessionLabels?.[provider]||'',
      dirty:hasDraft(),progress:tr('{a} van {b} goedgekeurd',{a:done,b:groups.length}),complete:!!groups.length&&done===groups.length})
  })
}
function receive(response){
  if(response.command==='stream'){
    if(awaiting&&pending.get(response.forRequest)?.chat===awaiting){
      awaiting.answer=((response.reset?'':awaiting.answer||'')+response.text).slice(0,80000)
      const el=$('#live-answer'),list=$('.messages')
      if(el&&list&&!el.dataset.scheduled){
        el.dataset.scheduled='1'
        requestAnimationFrame(()=>{
          if(!el.isConnected||!awaiting)return
          delete el.dataset.scheduled
          const bottom=list.scrollHeight-list.clientHeight-list.scrollTop<65
          el.innerHTML=message(awaiting.answer)
          if(bottom)list.scrollTop=list.scrollHeight
        })
      }
    }
    return
  }
  if(response.command==='openFolder'){
    if(!busy()&&!modal.open)browse(doc?.root).catch(report)
    return
  }
  const callback=pending.get(response.requestId)
  if(!callback)return
  pending.delete(response.requestId)
  if(response.code==='CLAUDE_AUTH_REQUIRED')needsClaudeLogin=true
  if(response.error)callback.reject(Object.assign(Error(translatedError(response.error)),{code:response.code,review:response.review}))
  else callback.resolve(response.value)
}
function api(endpoint,data={}){
  return new Promise((resolve,reject)=>{
    const requestId=++sequence
    pending.set(requestId,{resolve,reject,chat:endpoint==='chat'?awaiting:null})
    try{
      const session=['chat','conversation','openSession'].includes(endpoint)?doc?.sessions[provider]||'':undefined
      const reviewMode=doc?.scope?.mode||'auto'
      workspace.send({requestId,endpoint,data:{root:doc?.root,branch:doc?.branch,base:doc?.base,revision:doc?.revision,id:selected()?.id,provider,session,
        language,reviewMode,reviewProvider:provider,reviewToken:doc?.scope?.token,reviewVersion:doc?.scope?.version,visibleIds:endpoint==='approve'?selected()?.ids:undefined,...data}})
    }catch(error){pending.delete(requestId);reject(error)}
  })
}
function notice(text,error=false){
  clearTimeout(toast)
  $('#notice').hidden=false
  $('#notice').className=error?'error':''
  $('#notice').textContent=text
  toast=setTimeout(()=>$('#notice').hidden=true,error?8500:3300)
}
function busy(){
  if(!job)return false
  notice(tr('Wacht tot de huidige opdracht is afgerond.'))
  return true
}
function resetFocus(path=''){
  if(!path&&treeMode&&(onlyOpen||filter.trim()))path=currentPath()||''
  preferredFile=path
  node=0;symbolIndex=0;edit=false;history=false;scope=null;codeView.reset(path)
  $('.scroll')?.scrollTo(0,0)
}
function show(data,prefer,keep=false,refresh=false){
  $('.line-question:popover-open')?.hidePopover()
  $('#stale').hidden=true
  const prev=selected()
  const sameProject=keep&&(doc?.root===data.root||data.pull&&doc?.pull?.url===data.pull.url)&&doc.branch===data.branch&&doc.base===data.base
  const path=sameProject&&refresh?(preferredFile||prev?.paths[0]):''
  const focus=document.activeElement
  const scroll=$('.scroll')?.scrollTop,itemsTop=$('#items')?.scrollTop,chatTop=$('.messages')?.scrollTop
  const oldDraft=sameProject&&draftKey()
  if(doc?.root!==data.root){collapsed.clear();searchCollapsed.clear()}
  doc=data
  sizes.open(doc.root)
  document.body.classList.toggle('pull-review',!!doc.pull)
  if(doc.pull)edit=false
  document.body.classList.remove("starting")
  const list=visible()
  const match=refresh&&sameProject?selectionAfterRefresh(doc.groups,list,prev,path,scope?.id||codeView.active):list.find(i=>doc.groups[i].id===prefer)
  at=match??list.find(i=>!doc.groups[i].done&&!doc.groups[i].blocked)??list[0]??-1
  if(!sameProject)skippedItems.clear()
  else for(const id of skippedItems)if(!doc.groups.some(g=>g.id===id&&!g.done&&!g.blocked))skippedItems.delete(id)
  if(!sameProject)activeFolder=undefined
  if(activeFolder!==undefined){
    at=-1
    if(!['visuals','diagram'].includes(tab))tab='visuals'
  }
  const sameGroup=sameProject&&prev&&prev.id===selected()?.id
  if(!sameGroup)resetFocus(path&&selected()?.paths.includes(path)?path:'')
  else if(scope)scope=fileChunks(selected()).find(h=>h.id===scope.id)||null
  if(keep&&oldDraft!==draftKey())edit=false
  $('#start').hidden=true
  $('#start').replaceChildren()
  $('#shell').hidden=false
  document.title=doc.name+' · Trace'
  paint()
  commits.refresh()
  if(!refresh)return
  if(sameGroup){
    if(scroll!==undefined&&$('.scroll')){
      if(tab==='code')codeView.restoreScroll(scroll)
      else $('.scroll').scrollTop=scroll
    }
    $('#items').scrollTop=itemsTop
    $('.messages').scrollTop=chatTop
  }
  const field=focus.id==='filter'?$('#filter'):focus.matches('textarea')&&oldDraft===draftKey()?$('#compose textarea'):null
  if(field){
    field.focus({preventScroll:true})
    field.setSelectionRange(focus.selectionStart,focus.selectionEnd)
  }
}
async function openRepo(root,base='HEAD',refresh=false,interrupted=false,restore){
  if(busy())return
  if(refresh&&doc?.pull)root=doc.pull.url
  const remote=/^https:\/\//i.test(root)
  job=remote?tr('PR ophalen'):tr('Project lezen')
  if(remote&&!doc){
    $('#start').hidden=false
    $('#start').innerHTML=`<div class="pr-loading" role="status">
      ${icon('git-pull-request')}<h1>${tr('PR ophalen')}</h1>
      <p>${tr('Trace haalt de Git-versies op en vergelijkt de bestanden. De eerste keer kan dit even duren.')}</p>
      ${btn('stopPull',tr('Annuleren'),'outline')}</div>`
  }
  topbar()
  try{
    const reply=await api('open',{root:root.replace(/^"(.*)"$/,'$1'),base,reviewMode:refresh?doc?.scope?.mode||'auto':restore?.mode||'auto'})
    refs.clear()
    if(!refresh){filter='';onlyOpen=false;tab=restore?.section||'code';guided=false}
    if(interrupted)tab='code'
    $('#dialog').close()
    if(!reply.pull)config.recent=[{root:reply.root,base},...config.recent.filter(x=>x.root!==reply.root)].slice(0,12)
    job=''
    const preferred=restore&&(reply.groups.find(g=>g.id===restore.group)||reply.groups.find(g=>g.paths.includes(restore.path)))
    show(reply,preferred?.id,refresh,refresh)
    if(restore?.path&&preferred?.paths.includes(restore.path)&&preferredFile!==restore.path)choose(at,restore.path)
    if(interrupted)notice(tr('Code gewijzigd. Controleer de nieuwe diff en probeer opnieuw.'),true)
    else if(refresh)notice(tr('Review vernieuwd')+(reply.pull?' · '+reply.pull.head.slice(0,8):''))
  }catch(error){
    if(remote&&!doc){startPage(translatedError(error.message));return}
    throw error
  }finally{job='';topbar()}
}
function topbar(){
  const stopPull=job===tr('PR ophalen')?btn('stopPull',icon('square')+tr('Stop'),'abort'):''
  if(!doc){
    document.body.classList.add('starting')
    $('#top').innerHTML=brand+'<div class="spacer"></div>'+busyText()+settings()
  }else{
    const branch=esc(doc.branch)
    const basis=esc(doc.base===':index'?'Index':doc.base)
    $('#top').innerHTML=brand+`<div class="line"></div>
      ${btn('open',icon('folder-git-2')+'<b>'+esc(doc.name)+'</b>'+icon('chevron-down'),'project',tr('Project wisselen · ')+(doc.pull?.url||doc.root))}
      ${doc.pull?'<span class="branch">'+icon('git-branch')+'<span>'+branch+'</span></span>':btn('git:home',icon('git-branch')+'<span>'+branch+'</span>'+icon('chevron-down'),'branch',tr('Branches en worktrees'))}
      ${commits.syncButton(doc)}${launchPanel.top()}
      ${doc.pull?btn('pullInfo',icon('arrow-right')+'<span>'+basis+'</span>','pr-status',tr('PR-details')):btn('base',icon('git-compare-arrows')+`<span>${tr('Basis ')}<b>`+basis+'</b></span>'+icon('chevron-down'),'base',tr('Vergelijkingsbasis kiezen · ')+doc.base)}
      ${btn('pulls',icon('git-pull-request')+'<span>PR</span>','pull-open',tr('Pull request openen'))}
      <div class="spacer"></div>${busyText()}${stopPull}${analyses.size?btn('tasks',icon('loader-circle')+analyses.size,'outline',tr('AI-taken')):''}
      ${[tr('Agent bezig'),tr('Controles uitvoeren')].includes(job)?btn('stop',icon('square')+tr('Stop'),'abort'):''}
      ${btn('desk:home',icon('layout-dashboard')+`<span>${tr('Overzicht')}</span>`,'open-desk',tr('Reviewoverzicht'))}
      ${ico('reload','refresh-cw',tr('Review vernieuwen (R)'))}${settings()}
      <div class="line"></div>${btn('chat',icon('panel-right')+`<span>${tr('Chat')}</span>`,'chat-toggle',tr('Chat tonen of verbergen'))}`
  }
  iconize()
}
document.addEventListener('pointerdown',event=>{
  const menu=$('.view-options[open]')
  if(menu&&!menu.contains(event.target))menu.open=false
})
document.addEventListener('keydown',event=>{
  const menu=$('.view-options[open]')
  if(menu&&event.key==='Escape'){
    event.stopImmediatePropagation()
    menu.open=false
    menu.querySelector('summary').focus()
  }
},true)
function items(){
  const list=visible()
  const marked=treeMode?null:new Map(doc.files.filter(oneSided).map(f=>[f.path,f]))
  const content=treeMode?renderTree(treeData(),{doc,selected:at,activeFolder,path:currentPath(),collapsed:folded(),icon,esc}):list.map(i=>{
    const g=doc.groups[i]
    const checked=g.done,part=g.checked&&!checked
    const status=checked?tr('Goedgekeurd'):g.blocked?tr('Extern controleren'):g.notes.length?count(g.notes.length,tr('open opmerking'),tr('open opmerkingen')):part?g.checked+'/'+g.ids.length+tr(' blokken'):g.changed?tr('Opnieuw bekijken'):tr('Open')
    const state=checked?'ok':g.blocked?'lock':g.changed&&!part?'changed':i===at?'now':''
    const title=groupTitle(g)
    const file=marked.get(g.paths[0])
    const label=text=>file&&(text===short(file.path)||text===file.path)?fileLabel(file,esc,text):esc(text)
    const sub=g.ai?files(g.paths.length):short(g.paths[0])===title?(g.paths[0].includes('/')?g.paths[0].slice(0,g.paths[0].lastIndexOf('/')):blocks(g.ids.length)):short(g.paths[0])
    return `<button type="button" class="item${i===at?' active':''}" data-act="pick:${i}" aria-current="${i===at}" title="${esc(title+' · '+status+' · '+g.paths[0]+(file?fileSuffix(file):''))}">
      <span class="status ${state}" aria-label="${status}">${checked?icon('check'):g.blocked?icon('lock-keyhole'):g.changed&&!part?icon('rotate-cw'):''}</span>
      <span class="item-info"><span class="item-name">${label(title)}</span>
      <span class="meta"><span>${g.blocked||g.changed||part||g.notes.length?status:label(sub)}</span>${g.blocked?'':tally(g.add,g.del)}</span></span>
      ${g.flag&&!checked&&!g.blocked?icon('triangle-alert'):''}</button>`
  }).join('')
  $('#items').innerHTML=content||'<div class="empty-small">'+(doc.groups.length?tr('Geen resultaten.')+btn('clearFilters',tr('Toon alles'),'smallbtn'):tr('Geen wijzigingen in deze selectie.'))+'</div>'
  iconize()
}
async function changeReview(mode){
  if(busy()){queue();return}
  job=tr('Selectie laden');topbar()
  try{
    const reply=await api('selection',{reviewMode:mode})
    job='';refs.clear()
    show(reply,null,true,true)
  }catch(error){queue();throw error}
  finally{job='';topbar()}
}
function reviewPicker(){
  const s=doc.scope||{mode:'all'},linked=!!doc.sessions[provider]
  const parent=s.mode==='uncertainLast'?'last':s.mode==='uncertainSession'?'session':s.mode
  const choices=[['all',tr('Alle wijzigingen')],['session',tr('Deze sessie')],['last',tr('Laatste opdracht')]]
  const hint=linked?name(provider)+' · '+(doc.sessionLabels?.[provider]||tr('Gekoppelde sessie')):tr('Koppel een gesprek om op sessie te filteren.')
  return `<div class="scope-picker">
    <select id="review-scope" aria-label="${tr('Wijzigingen filteren')}" title="${esc(hint)}">${choices.map(([value,title])=>
      `<option value="${value}" ${parent===value?'selected':''} ${!linked&&value!=='all'?'disabled':''}>${title}</option>`).join('')}</select>
    ${parent==='all'?'':`${s.partial?`<small>${tr('Onvolledige historiek')}</small>`:''}
      ${s.unknown||s.uncertain?`<button type="button" class="scope-unknown" data-act="uncertain" aria-pressed="${s.uncertain}" title="${s.uncertain?tr('Terug naar de gekozen selectie'):tr('Bekijk gemengde blokken en wijzigingen zonder sluitend bewijs')}">
        ${icon(s.uncertain?'arrow-left':'circle-help')}<span>${tr('Niet met zekerheid toegewezen')}</span><strong>${fmt(s.unknown)}</strong></button>`:''}`}
  </div>`
}
function queue(){
  describe()
  const all=doc.groups,done=all.filter(g=>g.done).length
  if(treeMode)revealPath(folded(),currentPath())
  const blocked=all.filter(g=>g.blocked).length
  const total=all.length-blocked
  const sums=doc.files.reduce((r,f)=>[r[0]+f.additions,r[1]+f.deletions],[0,0])
  $('#queue').innerHTML=`<div class="queue-top"><div class="row"><h2>${tr('Wijzigingen')}</h2><span class="spacer"></span>${ico('queue','x',tr('Sluit lijst'),'compact')}</div>
    ${doc.pull?`<button type="button" class="pr-meta" data-act="pullInfo" title="${esc(doc.pull.title)}"><strong>${esc(doc.pull.title)}</strong><small>${doc.pull.provider==='github'?'GitHub':'Azure DevOps'} · #${doc.pull.number} · ${doc.pull.draft?tr('Concept')+' · ':''}${esc(doc.pull.author)}</small><span>${doc.pull.head.slice(0,8)} · ${tr('Alleen lokale review')}</span></button>`:reviewPicker()}
    <div class="progress-label"><span>${tr('{a} van {b} onderdelen goedgekeurd',{a:done,b:total})}</span>${blocked?'<span class="external">'+blocked+`${tr(' extern')}</span>`:''}</div>
    <div class="meter" role="progressbar" aria-label="${tr('Beoordeelde onderdelen')}" aria-valuenow="${done}" aria-valuemax="${total||1}"><span style="width:${total?done/total*100:0}%"></span></div>
    <div class="queue-mode" role="group" aria-label="${tr('Wijzigingen weergeven')}">
      <button type="button" data-act="queueMode:files" aria-pressed="${treeMode}">${tr('Mappen')}</button>
      <button type="button" data-act="queueMode:groups" aria-pressed="${!treeMode}">${tr('Functionele wijzigingen')}</button>
    </div>
    ${all.length?`<div class="row tools"><label class="search">${icon('search')}<input type="search" aria-label="${tr('Wijzigingen doorzoeken')}" placeholder="${tr('Zoek wijziging')}" value="${esc(filter)}" id="filter"></label>
      <button class="only ${onlyOpen?'on':''}" data-act="only" aria-pressed="${onlyOpen}" title="${tr('Alleen open wijzigingen')}">${icon('list-filter')}${tr(' Open')}</button></div>`:''}</div>
    ${guided?btn('guideOff',icon('route')+tr('Reviewvolgorde actief')+icon('x'),'guide-off',tr('Terug naar de volgorde van de lijst')):''}
    <div id="items"></div>
    <div class="queue-bottom">${total?btn('plan',icon('layers-2')+(doc.hasPlan?tr('Indeling beheren'):tr('Groepeer met AI')),'outline ai'):''}
    ${commits.queueButton(doc)}
    <div class="row counts">${files(doc.files.length)} <span class="spacer"></span>${tally(...sums)}</div></div>`
  items()
  $('#items .active')?.scrollIntoView({block:'nearest'})
}
function evidence(g){
  const key=doc.revision+g.id
  if(refs.has(key))return refs.get(key)
  if(impactPending!==key&&!g.blocked){
    impactPending=key
    api('impact').then(data=>refs.set(key,data)).catch(e=>refs.set(key,{error:e.message,hits:[]})).finally(()=>{
      if(impactPending===key)impactPending=''
      if(doc.revision+selected()?.id===key&&tab!=='code')panel()
    })
  }
}
function codeLines(hit){
  return `<div class="source">${hit.code.map((l,i)=>`<div class="src-line ${hit.start+i===hit.line?'focus':''}"><span>${hit.start+i}</span><code>${esc(l)}</code></div>`).join('')}</div>`
}
function diagram(g,data){
  const refs=groupRefs(data?.hits||[])
  if(!refs[symbolIndex])symbolIndex=0
  if(preferredFile&&refs.length){
    const activeSymbols=new Set(fileChunks(g).filter(h=>h.path===preferredFile).flatMap(h=>h.symbols||[]))
    if(!activeSymbols.has(refs[symbolIndex].symbol)){
      const match=refs.findIndex(r=>activeSymbols.has(r.symbol))
      if(match>=0){symbolIndex=match;node=0}
    }
  }
  const changes=preview(g,refs[symbolIndex]?.symbol)+impactChains(data,doc,{esc,btn,icon})
  if(!data)return changes+'<div class="loading">'+icon('loader-circle')+`${tr('Verwijzingen zoeken…')}</div>`
  if(data.error)return changes+'<div class="warning">'+esc(data.error)+'</div>'
  const limited=data.scanned<data.total||data.truncated
  const info=`<div class="footnote">${icon('info')}${fmt(data.scanned)}${tr(' van ')}${fmt(data.total)}${tr(' bronbestanden onderzocht. ')}${limited?tr('Selectie begrensd. '):''}${tr('Statische analyse kan dynamische aanroepen missen.')}</div>`
  if(!refs.length)return changes+`<div class="nohits"><h3>${tr('Geen andere verwijzingen gevonden')}</h3><p>${data.symbols.length?tr('Gezocht op ')+esc(data.symbols.join(', ')):tr('Geen bruikbare symboolnamen in dit diffblok.')}</p></div>${info}`
  const {symbol,items}=refs[symbolIndex]
  if(!items[node])node=0
  const hit=items[node],first=Math.floor(node/3)*3,shown=items.slice(first,first+3)
  const edges=shown.map((r,j)=>{
    const y=22+j*50,h=22+(shown.length-1)*25
    return `<path d="M0 ${h} H20 C54 ${h},46 ${y},80 ${y} H100" class="${first+j===node?'selected':''} ${r.engine?'':'indirect'}" vector-effect="non-scaling-stroke"/>`
  }).join('')
  const targets=shown.map((r,j)=>{
    const index=first+j
    const text=r.context&&r.context!==r.symbol?r.context:short(r.path)
    const suffix=`<small>${esc(short(r.path))}:${r.line}</small>`
    return `<button type="button" class="target ${index===node?'selected':''}" data-act="node:${index}" aria-pressed="${index===node}" title="${esc(r.path)}:${r.line}"><span><b>${esc(text)}</b>${suffix}</span><em class="${r.engine?'bound':''}">${esc(r.engine||tr('Naam'))}</em></button>`
  }).join('')
  const chooseSymbol=refs.length>1?`<select aria-label="${tr('Gewijzigd symbool')}" id="symbol">${refs.map(({symbol:s,items:v},i)=>`<option value="${i}" ${i===symbolIndex?'selected':''}>${esc(s)} (${v.length})</option>`).join('')}</select>`:''
  const pages=items.length>3?`<div class="pages">${ico('page:-1','chevron-left',tr('Vorige verbindingen'))}${first+1}–${first+shown.length} / ${items.length}${ico('page:1','chevron-right',tr('Volgende verbindingen'))}</div>`:''
  const txt=hit.engine?esc(hit.engine)+tr(' koppelt deze verwijzing aan de gewijzigde declaratie.'):tr('Alleen de naam komt overeen. Controleer of dit hetzelfde symbool is.')
  return changes+`<div class="refhead"><h3>${tr('Verwijzingen ')}<span>${items.length}</span></h3>${chooseSymbol}<span class="spacer"></span>${pages}</div>
    <div class="map"><div class="origin"><span>${icon('braces')}${tr(' Gewijzigd')}</span><strong>${esc(symbol)}</strong></div>
    <svg class="wires" viewBox="0 0 100 ${44+50*(shown.length-1)}" preserveAspectRatio="none" style="height:${44+50*(shown.length-1)}px" aria-hidden="true">${edges}</svg>
    <div class="targets">${targets}</div></div>
    <section class="detail"><details open><summary>${icon('corner-down-right')}${esc(hit.path)}:${hit.line} ${icon('chevron-down')}</summary>${codeLines(hit)}</details><p>${txt}</p></section>${info}`
}
function renderLines(h,compact){
  const note=explanations.inline(h.id)
  let old=h.oldStart,now=h.newStart
  const first=h.lines.findIndex(l=>l[0]==='-'||l[0]==='+')
  const min=compact?Math.max(0,first-1):0
  const max=compact?min+6:h.lines.length
  const lines=[]
  for(let i=0;i<Math.min(h.lines.length,max);i++){
    const l=h.lines[i],a=l[0]==='+',d=l[0]==='-',marker=l[0]==='\\'
    const left=a||marker?'':old++,right=d||marker?'':now++
    if(i<min)continue
    const other=d&&h.lines[i+1]?.startsWith('+')?h.lines[i+1]:a&&h.lines[i-1]?.startsWith('-')?h.lines[i-1]:null
    const [before,middle,after]=emphasize(l.slice(1),other?.slice(1))
    lines.push(note(left,right),`<div class="diffline ${a?'added':d?'removed':''}" ${marker?'':'tabindex="'+(i===min?0:-1)+'" data-line="'+(d?'old:'+left:'new:'+right)+'"'}><span>${left}</span><span>${right}</span><code>${esc(l[0])}${esc(before)}${middle?'<mark>'+esc(middle)+'</mark>':''}${esc(after)}</code></div>`)
  }
  return lines.join('')
}

function preview(g,symbol){
  const all=fileChunks(g),file=all.filter(h=>h.path===preferredFile)
  const h=pickPreview(file.length?file:all,doc.approved,symbol)
  if(preferredFile!==h.path){
    setCurrentFile(h.path)
    if(g.paths.length>1)codeView.reset(h.path)
  }
  const label=fileLabel(h,esc)
  return `<div class="row diffheader"><h3>${tr('Gewijzigde code')}</h3><span class="spacer"></span>${explanations.button()}${btn('tab:code',(g.ids.length>1?tr('Alle ')+blocks(g.ids.length):tr('Volledige diff'))+' '+icon('arrow-right'),'smallbtn')}</div>
    ${explanations.slot()}
    <article class="patch" data-block="${h.id}"><div class="filename">${icon('file-code-2')}<b>${label}</b>${doc.approved.includes(h.id)?icon('circle-check'):''}${tally(h.add,h.del)}${explanations.button(h.id)}</div>${explanations.slot(h.id)}
      ${h.lines.length?'':'<div class="hunk">'+esc(diffHeading(h))+'</div>'}<div class="annotated-lines" data-layout="preview">${renderLines(h,true)}</div>
      ${h.lines.length>6?`<div class="truncated">${tr('Fragment van dit blok')}</div>`:''}</article>`
}
lineQuestions({api,esc,message,icon,iconize,startAnalysis,finishAnalysis,contextKey,
  target:id=>explanationTarget(doc,selected(),id),agent:()=>name(provider)})
const explanations=createExplanations({btn,icon,esc,message,name,getContext:()=>({doc,provider,current:selected()})})
const codeView=createCodeView({api,esc,icon,iconize,btn,tally,report,explanations,onFile:setCurrentFile,onApproval:showFileApproval})
function showFileApproval(file){
  const slot=$('#file-approval')
  if(!slot)return
  slot.file=file
  slot.innerHTML=!file?'':file.complete?
    btn('approveFile',icon('file-check')+tr('Bestand goedkeuren ({n})',{n:fmt(file.ids.length)}),'outline',tr('Alle open blokken in {path} goedkeuren',{path:file.path})):
    btn('code:full',icon('file-code-2')+tr('Heel bestand'),'outline',file.path)
}
function testsView(g,data){
  if(!data)return '<div class="loading">'+icon('loader-circle')+`${tr('Testbestanden zoeken…')}</div>`
  const tests=data.hits.filter(h=>h.test)
  const result=doc.checks.find(c=>c.revision===doc.revision&&!c.drift)
  const latest=result?result.label+' · '+(result.after.state==='pass'?tr('Geslaagd'):tr('Controleer het resultaat')):tr('Nog geen controles uitgevoerd op deze versie.')
  const changed=g.paths.filter(p=>/tests?[/._]|[./]spec[./]/i.test(p))
  return `<div class="desk-tools">${btn('desk:quality',icon('play')+tr('Controles uitvoeren'),'outline')}<small>${tr('Project')} · ${esc(latest)}</small></div><small>${tr('Deze controle zegt niets over de testdekking van dit onderdeel.')}</small><h3>${tests.length}${tr(' mogelijke testverwijzingen')}</h3>
    ${changed.length?`<div class="note">${tr('Gewijzigde tests: ')}`+esc(changed.join(', '))+'</div>':''}
    ${tests.map(h=>`<details><summary>${icon('flask-conical')} ${esc(h.path)}:${h.line}${icon('chevron-down')}</summary>${codeLines(h)}</details>`).join('')}
    ${data.error?esc(data.error):''}${btn('askTests',tr('Vraag om een testvoorstel ')+icon('arrow-up-right'),'outline')}`
}
const analyses=new Map()
function contextKey(){
  return JSON.stringify([doc?.root,doc?.branch,doc?.base,doc?.revision,doc?.scope?.token,provider,language])
}
function activeAnalysis(key){
  return [...analyses.values()].find(t=>t.key===key&&t.context===contextKey())
}
function startAnalysis(key,label){
  const task={id:crypto.randomUUID(),key,label,context:contextKey()}
  analyses.set(task.id,task)
  topbar()
  return task
}
function taskList(){
  dialog(tr('AI-taken'),[...analyses.values()].map(t=>'<div class="row"><span>'+esc(t.label)+'</span><span class="spacer"></span>'+btn('stopTask:'+t.id,tr('Stop'),'outline')+'</div>').join(''))
  $('#validation').dataset.tasks='true'
}
function finishAnalysis(task){
  analyses.delete(task.id)
  topbar()
  if(modal.open&&$('#validation')?.dataset.tasks)analyses.size?taskList():modal.close()
}
async function analyseReview(route,body,label){
  if(activeAnalysis(route))return taskList()
  modal.close()
  const task=startAnalysis(route,label)
  try{
    const reply=await api(route,{...body,taskId:task.id})
    if(task.context!==contextKey())return
    if(!job&&reply.scope?.token===doc.scope?.token)show(reply,null,true,true)
    notice(route==='plan'?tr('AI-indeling klaar'):label+' · '+tr('Klaar'))
  }finally{finishAnalysis(task)}
}
const screenshots=createScreenshots({icon,esc,api,status(button,loading,ready,requiresLogin,stale){
  const badge=loading?icon('loader-circle'):stale?'<span class="badge warn">'+icon('triangle-alert')+tr('Verouderd')+'</span>':requiresLogin?icon('log-in'):ready?icon('circle-check'):''
  button.innerHTML=icon('panels-top-left')+tr('Visuals')+badge
  button.title=stale?tr('Verouderd'):requiresLogin?tr('Aanmelding nodig voor deze pagina.'):''
  iconize()
}})
function visualStatus(g,images=[]){
  if(!images.length)return ''
  const fresh=!images.some(item=>item&&outdated(doc,g,item))
  return '<span class="badge '+(fresh?'green':'warn')+'">'+icon(fresh?'circle-check':'triangle-alert')+(fresh?tr('Actueel'):tr('Verouderd'))+'</span>'
}
function diagramView(g){
  const v=g.visual,d=v?.diagram
  const flow=(title,steps)=>'<section><h3>'+title+'</h3><ol>'+steps.map(s=>'<li>'+message(s)+'</li>').join('')+'</ol></section>'
  const pending=activeAnalysis('visual:'+g.id)
  const action=pending?icon('loader-circle')+tr('Diagram maken')+btn('stopTask:'+pending.id,tr('Stop'),'outline'):
    btn(g.folder===undefined?'visual':'makeDirVisual:'+encodeURIComponent(g.folder),icon(v?'refresh-cw':'workflow')+(v?tr('Diagram vernieuwen'):tr('Diagram aanvragen')),'primary')
  const controls='<div class="row">'+action+'<small>'+name(provider)+tr(' · Alleen lezen')+'</small></div>'
  if(!v)return '<div class="emptybox">'+icon('workflow')+'<b>'+tr('Vergelijk het gedrag voor en na deze wijziging.')+'</b>'+controls+'</div>'
  const stale=outdated(doc,g,v)
  return '<div class="visual">'+controls+visualStatus(g,[v])+
    (stale?'<p class="warning">'+icon('triangle-alert')+tr('De vergelijking of selectie is gewijzigd sinds dit schema werd gemaakt.')+'</p>':'')+
    '<p class="muted">'+name(v.provider)+' · '+new Date(v.time).toLocaleString(locale())+' · '+tr('AI-schema op basis van de code. De toepassing is niet uitgevoerd.')+'</p>'+
    '<div class="scenario">'+message(d.scenario)+'</div><div class="flows">'+flow(tr('Voorheen'),d.before)+flow(tr('Nu'),d.after)+'</div>'+
    '<h3>'+tr('Waar moet je op letten?')+'</h3>'+message(d.check)+'</div>'
}
function visualTabs(g){
  return [['visuals','panels-top-left',tr('Visuals')],['diagram','workflow',diagramLabel(g)]]
}
function diagramLabel(g){
  return tr('Diagram')+(activeAnalysis('visual:'+g.id)?icon('loader-circle'):g.visual?visualStatus(g,[g.visual]):'')
}
function navigation(tabs){
  return tabs.map(([k,n,t])=>`<button data-act="tab:${k}" class="${tab===k?'here':''}" aria-pressed="${tab===k}">${icon(n)}${t}</button>`).join('')
}
function panel(){
  const g=reviewItem()
  if(!g||!$('.panel'))return
  const el=$('.panel')
  const visual=!g.blocked&&hasVisualChanges(doc,g)
  if(g.folder!==undefined&&!g.ids.length)el.innerHTML='<p>'+tr('Geen leesbare wijzigingen.')+'</p>'
  else if(g.blocked)el.innerHTML='<div class="emptybox">'+icon('shield-alert')+`<b>${tr('Handmatige controle nodig')}</b>`+esc(g.paths[0])+`<p>${tr('Deze wijziging is niet ingelezen en kan hier niet worden goedgekeurd.')}</p></div>`
  else if(tab==='visuals'){
    if(!visual)el.innerHTML='<div class="emptybox">'+icon('panels-top-left')+'<b>'+tr('Er is niets visueels gewijzigd')+'</b></div>'
    else if(doc.pull)el.innerHTML='<div class="emptybox">'+tr('Geen automatische screenshots voor pull requests.')+'</div>'
    else el.innerHTML=screenshots.markup()
  }
  else if(tab==='diagram')el.innerHTML=diagramView(g)
  else if(tab==='code')codeView.show(el,doc,g)
  else el.innerHTML=tab==='tests'?testsView(g,evidence(g)):diagram(g,evidence(g))
  iconize()
  screenshots.load(doc,g,visual&&!doc.pull&&$('[data-act="tab:visuals"]'),onlyOpen,filter)
}
function review(){
  describe()
  const g=selected(),all=doc.groups
  const showingCode=tab==='code'&&g&&!g.blocked
  $('#review').classList.toggle('view-code',!!showingCode)
  if(!showingCode)codeView.leave()
  const mobile=btn('queue',icon('panel-left')+tr('Wijzigingen'),'compact smallbtn')
  if(activeFolder!==undefined)return folderReview(mobile)
  if(!g&&!all.length&&doc.scope&&doc.scope.mode!=='all'){
    const s=doc.scope
    const why=s.uncertain?tr('Er zijn geen onzekere blokken.'):s.mode==='last'?tr('Geen huidig diffblok kon met zekerheid aan de laatste opdracht worden gekoppeld.'):tr('Geen huidig diffblok kon met zekerheid aan dit gesprek worden gekoppeld.')
    $('#review').innerHTML=mobile+`<div class="emptybox clean">${icon('list-filter')}<h1>${tr('Geen wijzigingen in deze selectie')}</h1><p>${why}</p>${s.unknown&&!s.uncertain?btn('uncertain',tr('Niet met zekerheid toegewezen (')+s.unknown+')','primary'):''}${btn('allChanges',tr('Alle wijzigingen'),'outline')}</div>`
    iconize()
    return
  }
  if(!g){
    if(doc.pull&&!all.length){
      $('#review').innerHTML=mobile+`<div class="emptybox clean"><h1>${tr('Geen wijzigingen in deze pull request')}</h1>${btn('pullInfo',tr('PR-details'),'outline')}</div>`
      iconize();return
    }
    const noMatches=all.length>0
    $('#review').innerHTML=mobile+`<div class="emptybox clean">${icon(noMatches?'list-filter':'circle-check-big')}<h1>${noMatches?tr('Geen onderdelen in deze selectie'):tr('Geen wijzigingen')}</h1><p>${noMatches?tr('Wis je filters om de volledige review te zien.'):tr('De werkmap komt overeen met deze basis. Kies een andere branch om eerdere commits te bekijken.')}</p>${noMatches?btn('clearFilters',tr('Toon alles'),'primary'):btn('base',tr('Kies vergelijkingsbasis'),'primary')}</div>`
    iconize()
    return
  }
  const done=all.every(t=>t.done||t.blocked),hasNext=remainingItems().some(i=>i!==at)
  const tabs=[['impact','workflow','Impact'],['code','code-xml','Code'],['tests','flask-conical',tr('Tests')],...visualTabs(g)]
  const split= !g.blocked&&splitFor(doc,{group:g})
  const tag=g.done?'<span class="badge green">'+icon('check')+`${tr('Goedgekeurd')}</span>`:split&&g.flag==='Verwijdering'?'<span class="badge green">'+tr('Interfaces opgesplitst')+'</span>':g.flag?'<span class="badge warn">'+icon('triangle-alert')+esc(tr(g.flag))+'</span>':''
  const detail=g.partial?tr('Deel van dit onderdeel · ')+blocks(g.ids.length):g.ai?message(g.summary):g.paths.length>1?files(g.paths.length):tab==='tests'?esc(g.paths[0]):''
  const pending=g.ids.length-g.checked
  const action=pending>1?tr('{n} blokken goedkeuren',{n:fmt(pending)}):tr('Blok goedkeuren')
  const help=action+(hasNext?tr(' en verder'):'')+approvalHelp()
  const label=done?(all.some(g=>g.blocked)?tr('Leesbare onderdelen afgerond'):tr('Alles goedgekeurd')):''
  $('#review').innerHTML=`<div class="scroll">${mobile}
    <section class="heading"><div class="row"><span class="kicker">${tr('Onderdeel {n} van {total}',{n:at+1,total:all.length})}</span>
      <span class="type">${g.ai?tr('AI-indeling'):tr('Lokaal gegroepeerd')}</span><span class="spacer"></span>${tag}
      ${g.notes.length?btn('desk:notes',icon('message-square-text')+g.notes.length,'smallbtn',tr('Open opmerkingen')):''}
      ${g.blocked?'':ico('desk:part','ellipsis',tr('Opmerkingen en Git-acties'))}</div>
      ${g.recheck.length?'<div class="warning">'+icon('rotate-cw')+tr('Opnieuw beoordelen door wijzigingen in ')+esc(g.recheck.join(', '))+'</div>':''}
      ${g.legacy?`<small>${tr('Oudere goedkeuring zonder controle van afhankelijkheden. Heropen en beoordeel opnieuw om ze te volgen.')}</small>`:g.limited?`<small>${tr('De controle van afhankelijkheden was beperkt. Bekijk Impact voor het bereik.')}</small>`:''}
      <h1>${esc(groupTitle(g))}</h1>${detail?g.ai?'<div class="ai-text">'+detail+'</div>':'<p class="filepath">'+detail+'</p>':''}
      ${g.risk?'<div class="ai-risk">'+icon('message-circle')+'<b>'+tr('AI-inschatting')+'</b>'+message(g.risk)+'</div>':''}
    </section>
    <nav aria-label="${tr('Onderdeel')}">${navigation(tabs)}
      <span class="spacer"></span><span class="origin-label">${tally(g.add,g.del)}</span>
      ${returnMessage?.key===conversationKey()?btn('backMessage',icon('messages-square')+tr('Terug naar bericht'),'smallbtn'):''}
    </nav>
    <div class="panel"></div></div>
    <footer>${done?'<span class="success">'+icon('circle-check')+label+'</span>':g.blocked||g.done?'':'<span class="approval-effect">'+icon(doc.pull?'lock-keyhole':'git-commit-horizontal')+(doc.pull?tr('Alleen lokale review'):tr('Goedkeuren staget de code'))+'</span>'}
      <span class="spacer"></span>
      ${done?'':btn('next',icon('skip-forward')+(g.done||g.blocked?tr('Volgende'):tr('Overslaan')),'outline',g.done||g.blocked?tr('Volgende open wijziging'):tr('Open laten en verdergaan'))}
      ${tab==='code'?'<span id="file-approval"></span>':''}
      ${g.blocked?`<span class="muted">${tr('Extern controleren')}</span>`:g.done?btn('approve',icon('undo-2')+tr('Heropenen'),'outline'):btn('approve',icon('check')+action+(hasNext?tr(' en verder'):''),'primary',help)}
    </footer>`
  panel()
}
function message(text){
  return chatMarkup(text,esc,doc?.files)
}
function changedGroups(m){
  if(!m.newBlocks?.length&&!m.removed)return ''
  const updated=doc.groups.flatMap((g,i)=>g.ids.some(id=>m.newBlocks.includes(id))?[btn('delta:'+i,icon('file-diff')+esc(groupTitle(g))+(g.paths.some(p=>!m.paths.includes(p))?tr(' · extra bestand'):''))]:[])
  return `<div class="change-set"><b>${tr('Na deze opdracht')}</b><small>`+m.newBlocks.length+tr(' nieuwe of gewijzigde blokken · ')+m.removed+`${tr(' vervallen')}</small>`+updated.join('')+(m.gone.length?`<small>${tr('Uit de diff verdwenen: ')}`+esc(m.gone.join(', '))+'</small>':'')+'</div>'
}
function scopeLabel(){
  const g=selected()
  if(!g||g.blocked)return tr('Zonder diff')
  if(!scope)return files(g.paths.length)+' · '+blocks(g.ids.length)
  return codeRange(scope)
}

let conversation={key:'',messages:[]},returnMessage,needsClaudeLogin=false
const loginButton=()=>btn('claudeLogin',icon('log-in')+tr('Opnieuw inloggen'),'smallbtn claude-login-button',tr('Opnieuw inloggen bij Claude Code'))
const loginWarning=()=>`<div class="claude-login-warning" role="alert"><span>${tr('Claude Code is niet meer aangemeld.')}</span>`+loginButton()+'</div>'
const conversationKey=()=>JSON.stringify([doc.root,doc.branch,doc.base,provider,doc.sessions[provider]||''])
const conversationHtml=()=>renderConversation(conversation,doc,provider,doc.sessions[provider],{name,icon,esc,btn,message})
function updateTranscript(older=false){
  if(history||!doc.sessions[provider]||conversation.key!==conversationKey())return
  const list=$('.messages'),box=$('#transcript')
  if(!box||!list)return
  const y=list.scrollTop,previous=list.scrollHeight
  const follow=previous-y-list.clientHeight<60
  const expanded=new Set([...box.querySelectorAll('.chat-sources[open]')].map(el=>el.closest('[data-message]').dataset.message))
  const focus=document.activeElement
  const activeSource=focus?.closest('.chat-sources')?.closest('[data-message]')?.dataset.message
  box.innerHTML=conversationHtml()
  for(const el of box.querySelectorAll('.chat-sources')){
    const key=el.closest('[data-message]').dataset.message
    el.open=expanded.has(key)
    if(key===activeSource){
      const target=focus.dataset.act&&el.querySelector('[data-act="'+CSS.escape(focus.dataset.act)+'"]')
      const nextFocus=target||el.querySelector('summary')
      nextFocus.focus({preventScroll:true})
    }
  }
  const status=$('#conversation-state')
  if(status){
    status.innerHTML=conversation.busy?'<span class="running">'+icon('loader-circle')+`${tr('Agent bezig')}</span>`:conversation.error?tr('Offline'):''
  }
  const hint=$('#compose small')
  if(hint&&!edit)hint.textContent=conversation.busy?tr('Sessie bezig · vragen worden apart beantwoord'):tr('Alleen lezen')
  const submit=$('#compose button[type="submit"]')
  if(submit)submit.disabled=!!((conversation.busy&&edit)||job||!config.available[provider])
  iconize()
  list.scrollTop=older?y+list.scrollHeight-previous:follow?list.scrollHeight:y
}
async function loadConversation(force=false,older=false){
  if(!workspace.active||!doc||history||!doc.sessions[provider]||document.hidden||job||modal.open)return
  const current=conversation
  if(current.key!==conversationKey()||current.loading||older&&!current.cursor)return
  if(!force&&!older&&Date.now()-(current.checked||0)<3500)return
  const cursor=older?current.cursor:undefined
  current.loading=true
  current.older=older
  if(older&&$('[data-act="older"]'))$('[data-act="older"]').disabled=true
  try{
    const page=await api('conversation',{cursor,version:force||older?undefined:current.version})
    if(current!==conversation||current.key!==conversationKey()||page.session!==doc.sessions[provider])return
    if(awaiting?.session===current.key)return
    const redraw=!page.unchanged||current.busy!==page.busy||current.error
    Object.assign(current,mergePage(current,page,older),{error:'',checked:Date.now(),loading:false,older:false})
    if(current.delivered&&current.messages.some(m=>m.id===current.delivered.assistantId))delete current.delivered
    if(redraw)updateTranscript(older)
  }catch(error){
    if(current!==conversation||current.key!==conversationKey())return
    if(error.code==='STALE_REVIEW'){current.checked=0;return}
    current.error=error.message
    current.checked=Date.now()
    current.loading=false
    current.older=false
    updateTranscript()
  }finally{
    current.loading=false
    current.older=false
    if(current.again){current.again=false;loadConversation(true)}
  }
}
function refreshChat(){
  if(!doc||!doc.sessions[provider]||history)return
  if(conversation.loading)conversation.again=true
  else loadConversation(true)
}
function jumpFromConversation(id,key,fileIndex){
  if(fileIndex!==undefined){
    const file=doc.files[fileIndex]
    if(!file||file.omitted)return
    const index=doc.groups.findIndex(g=>g.paths.includes(file.path)&&!g.blocked)
    if(index<0)return
    returnMessage={key:conversationKey(),message:key}
    filter='';onlyOpen=false;tab='code'
    choose(index,file.path)
    codeView.showFile()
    codeView.restoreScroll(0)
    document.body.classList.remove('chat-open')
    notice(tr('Bestand genoemd · geen specifiek blok gekoppeld'))
    return
  }
  const i=doc.groups.findIndex(g=>g.ids.includes(id))
  const file=doc.files.find(f=>f.hunks.some(h=>h.id===id))
  if(i<0||!file)return notice(tr('Dit blok staat niet meer in de huidige diff.'))
  returnMessage={key:conversationKey(),message:key}
  if(!visible().includes(i)){filter='';onlyOpen=false}
  tab='code'
  choose(i,file.path)
  codeView.jump(id)
  document.body.classList.remove('chat-open')
}
function backToMessage(){
  if(returnMessage?.key!==conversationKey())return
  const target=returnMessage.message
  history=false
  revealChat()
  chat()
  const el=document.querySelector('[data-message="'+CSS.escape(target)+'"]')
  if(el){
    el.scrollIntoView({block:'center'})
    el.tabIndex=-1
    el.focus({preventScroll:true})
  }else notice(tr('Laad oudere berichten om dit antwoord terug te vinden.'))
}
function chat(){
  describe()
  const g=selected(),isCode=provider==='codex'
  const id=doc.sessions[provider],key=conversationKey()
  if(conversation.key!==key){
    conversation={key,messages:[],loading:false}
    returnMessage=null
  }
  const sessionTitle=id?(doc.sessionLabels?.[provider]||tr('Gekoppelde sessie')):tr('Sessie kiezen')
  const head=`<div class="agent-logo ${isCode?'':'claude'}">${icon(isCode?'square-terminal':'asterisk')}</div>${name(provider)}`
  const submit=job===tr('Agent bezig')
  const steer=submit&&isCode&&awaiting?.key===draftKey()&&awaiting.session===key
  const ready=!!(id||g&&!g.blocked)&&config.available[provider]
  const waiting=awaiting&&awaiting.session===key
  const recovery=ready&&recoverableDraft(drafts,doc,provider)
  const ctx=scopeLabel()
  const blank=!config.available[provider]?tr('Deze CLI is niet geïnstalleerd. Kies een beschikbare agent.'):tr('Kies een sessie of selecteer een leesbare wijziging.')
  const previous=$('.messages'),same=previous?.dataset.view===key+history
  const top=same&&previous.scrollHeight-previous.scrollTop-previous.clientHeight>60?previous.scrollTop:null
  const status=conversation.busy?'<span class="running">'+icon('loader-circle')+`${tr('Agent bezig')}</span>`:conversation.error?tr('Offline'):''
  const reviewLog=()=>doc.messages.map(m=>`<small>${name(m.provider)} · ${esc(m.title)}</small><div class="bubble">${esc([m.question,...(m.extra||[])].join('\n'))}</div><div class="response"><b class="row">${name(m.provider)}</b><div>${message(m.answer)}</div></div>${changedGroups(m)}`).join('')||`<p class="muted">${tr('Nog geen lokale reviewopdrachten.')}</p>`
  const blankChat=ready?`<div class="startchat"><h3>${tr('Over deze wijziging')}</h3>
      ${g?.flag==='Verwijdering'?btn('askRemoval',icon('git-fork')+tr('Welke aanroepers gebruiken dit nog?'),'suggest'):g?.recheck?.length?btn('askImpact',icon('git-fork')+tr('Waarom opnieuw bekijken?'),'suggest'):g?.paths?.some(p=>/tests?[/._]|[./]spec[./]/i.test(p))?btn('askTests',icon('flask-conical')+tr('Welke tests ontbreken?'),'suggest'):tr('Klik op een coderegel om er een vraag over te stellen.')}</div>`:'<p class="muted">'+esc(blank)+'</p>'
  const canLogin=!isCode&&config.available.claude
  $('#chat').innerHTML=`<div class="chat-head"><div class="row agent-row">${btn('sessions',head+icon('chevron-down'),'agent',name(provider)+tr(' · Agent en sessie kiezen'))}<span class="spacer"></span>${canLogin&&!needsClaudeLogin?loginButton():''}${ico('chat','x',tr('Chat sluiten'),'compact')}</div>
    ${canLogin&&needsClaudeLogin?loginWarning():''}
    <div class="row chat-state">${btn('sessions',icon(id?'link-2':'messages-square')+'<span>'+esc(sessionTitle)+'</span>'+icon('chevron-down'),'session-trigger'+(id?' linked':''),sessionTitle+(id?tr(' · Sessie wijzigen'):''))}</div>
    <div class="chat-tabs">${btn('sessionView',tr('Gesprek'),!history?'chosen':'')}${btn('reviewView',tr('Reviewhistoriek'),history?'chosen':'')}</div>
    ${!history&&id?`<div class="chat-launch">${btn('openSession',icon('external-link')+tr('Openen in ')+name(provider),'smallbtn')}<span class="spacer"></span><span id="conversation-state">${status}</span>${ico('reloadConversation','refresh-cw',tr('Gesprek vernieuwen'))}</div>`:''}</div>
    <div class="messages" data-view="${esc(key+history)}">${history?`<small class="muted">${tr('Lokale reviewopdrachten voor dit project')}</small>`+reviewLog():''}
    ${!history&&id?'<div id="transcript">'+(!conversation.checked&&!conversation.messages.length?'<div class="running" role="status">'+icon('loader-circle')+`${tr('Gesprek laden…')}</div>`:conversationHtml())+'</div>':''}
    ${!history&&waiting?'<div class="bubble">'+esc(awaiting.question)+'</div><div class="response"><b class="row">'+name(provider)+'</b><div id="live-answer">'+message(awaiting.answer)+'</div></div>':''}
    ${!history&&!id&&!waiting?blankChat:''}
    ${submit?'<div class="running">'+icon('loader-circle')+job+'…</div>':''}</div>

    <div class="composer-wrap" ${history?'hidden':''}><div class="link-context">${scope?btn('unscope',icon('focus')+esc(ctx)+icon('x'),'smallbtn',ctx+tr(' · Volledig onderdeel bespreken')):'<span>'+icon('paperclip')+esc(ctx)+'</span>'}</div>
    ${recovery?btn('recoverDraft',icon('undo-2')+tr('Concept uit vorige diff ophalen'),'suggest',tr('Tekst toevoegen als vraag over de huidige selectie')):''}
    <form id="compose" class="composer ${edit?'edit':''}">
    <div class="modes" role="group" aria-label="${tr('Werkwijze')}">${[tr('Vragen'),tr('Aanpassen')].map((m,i)=>`<button type="button" data-act="mode:${i}" aria-pressed="${edit===!!i}">${icon(i?'pencil-line':'message-circle')}${m}</button>`).join('')}</div>
    <textarea aria-label="${tr('Opdracht voor')} ${name(provider)}" maxlength="8000" rows="3" placeholder="${edit?tr('Welke aanpassing wil je?'):!ready&&!doc.pull?'/project status':tr('Stel een vraag aan ')+name(provider)+'…'}" ${!ready&&(doc.pull||edit)?'disabled':''}>${esc(drafts.get(draftKey())||'')}</textarea>
    <div class="row"><small>${conversation.busy&&!submit&&!edit?tr('Sessie bezig · vragen worden apart beantwoord'):edit?tr('Kan bestanden wijzigen'):tr('Alleen lezen')}</small><div class="spacer"></div>
    ${submit?ico('stop','square',tr('Stop opdracht'),'send'):''}${steer?'<button type="submit" class="primary">'+tr('Bijsturen')+'</button>':submit?'':'<button type="submit" class="send" aria-label="'+(edit?tr('Opdracht controleren'):tr('Vraag versturen'))+'" '+(!ready||job||(conversation.busy&&edit)?'disabled':'')+'>'+icon('arrow-up')+'</button>'}</div></form></div>`
  iconize()
  const list=$('.messages')
  list.scrollTop=top??list.scrollHeight
  if(!history&&id){
    list.addEventListener('scroll',()=>{if(list.scrollTop<35&&list.isConnected&&conversation.cursor)loadConversation(false,true)},{passive:true})
    if(!conversation.checked)loadConversation()
  }
}
function paint(){
  topbar();queue();review();chat()
}
function choose(i,path=''){
  if(!doc.groups[i]||job===tr('Controleren'))return
  if(activeFolder!==undefined){
    activeFolder=undefined
    if(tab!=='code')tab=previousTab
  }
  at=i;resetFocus(path)
  document.body.classList.remove('list-open')
  queue();review();chat()
}
function syncSelection(){
  const list=visible()
  if(activeFolder!==undefined){review();items();return}
  if(!list.includes(at)){
    at=list[0]??-1
    resetFocus()
    review()
    chat()
  }else if(treeMode&&preferredFile&&currentPath()!==preferredFile){
    preferredFile=currentPath()||''
    codeView.reset(preferredFile)
    symbolIndex=0;node=0
    review()
  }else updateNextButton()
  if(treeMode)revealPath(folded(),currentPath())
  items()
}
function updateNextButton(){
  if(job===tr('Controleren'))return
  const hasNext=remainingItems().some(i=>i!==at)
  const approve=$('footer .primary')
  const text=approve?.lastChild
  if(text?.nodeType===Node.TEXT_NODE){
    const suffix=tr(' en verder')
    const action=text.textContent.endsWith(suffix)?text.textContent.slice(0,-suffix.length):text.textContent
    text.textContent=action+(hasNext?suffix:'')
    approve.title=text.textContent+approvalHelp()
    approve.setAttribute('aria-label',approve.title)
  }
}
function remainingItems(){
  return remainingReviewItems(doc.groups,visible(),skippedItems)
}
function skipItem(){
  if(modal.open)modal.close()
  if(!selected())return
  if(!selected().done&&!selected().blocked)skippedItems.add(selected().id)
  if(remainingItems().length)return next()
  guided=false
  paint()
  return desk.action('home')
}
function next(i=at){
  const list=remainingItems()
  if(!list.length&&guided&&skippedItems.size){
    guided=false
    paint()
    return desk.action('home')
  }
  const order=doc.order,split=order.indexOf(i)+1
  const target=guided?(order.slice(split).concat(order.slice(0,split)).find(n=>list.includes(n))??-1):moveIndex(list,i)
  if(target!==-1&&target!==at)return choose(target)
  if(!visible().includes(at)){at=visible()[0]??-1;resetFocus()}
  paint()
}
function approvalHelp(){
  return doc.pull?tr(' (Ctrl+Enter). Git blijft ongewijzigd.'):tr(' (Ctrl+Enter). Lokale wijzigingen worden gestaged.')
}
async function requestApproval(){
  const g=selected()
  if(!g||g.blocked||busy())return
  const pending=g.ids.length-g.checked
  if(g.done||pending<=1)return approve()
  dialog(tr('Onderdeel goedkeuren'),`<p>${doc.pull?tr('Je keurt alle open blokken van dit onderdeel binnen de huidige selectie goed. Trace bewaart je keuze lokaal.'):tr('Goedgekeurde lokale blokken worden meteen gestaged.')}</p><blockquote>`+esc(groupTitle(g))+'</blockquote>'+btn('confirmGroup',tr('{n} blokken goedkeuren',{n:fmt(pending)}),'primary')+btn('close',tr('Annuleren'),'ghost'))
}
let pendingReview
async function approve(hunk,file,stage=!doc.pull,stageConfirmation){
  if(busy())return
  const g=selected()
  if(!g||g.blocked)return
  const owner=hunk?doc.groups.find(item=>item.ids.includes(hunk)):g
  if(!owner||owner.blocked)return
  const undo=file?false:hunk?doc.approved.includes(hunk):g.done
  const target=file?{approvalFile:file.path,visibleIds:file.ids}:{id:owner.id,visibleIds:owner.ids,hunk}
  const offset=$('.scroll')?.scrollTop||0
  job=tr('Controleren')
  const before=doc
  try{
    doc=await withApprovalFeedback($('#review'),hunk,undo,()=>api('approve',{...target,undo,stage,stageConfirmation}),!!file)
  }catch(error){
    if(undo||error.code!=='STAGE_REVIEW'||!error.review)throw error
    pendingReview={before,group:g.id,hunk,file,token:error.review.token}
    dialog(tr('Controle voor het stagen'),reviewOptions(error.review,esc,btn))
    return
  }finally{job=''}
  skippedItems.delete(owner.id)
  if(!undo&&!stage&&!doc.pull)notice(tr('Goedgekeurd zonder stagen'))
  if(doc.base===':index'||doc.groups.length!==before.groups.length){
    const updated=doc
    doc=before
    show(updated,null,true,true)
    return
  }
  commits.refresh()
  if(file&&!selected()?.done){
    const remaining=doc.files.find(f=>f.hunks.some(h=>selected()?.ids.includes(h.id)&&!doc.approved.includes(h.id)))
    if(remaining){
      codeView.reset(remaining.path)
      paint()
      return
    }
  }
  if(!undo&&!hunk){
    next()
    if((stage||doc.pull)&&selected()?.id!==g.id)notice(tr('Goedgekeurd · ')+groupTitle(g))
  }else if(!visible().includes(at))next()
  else {
    if(treeMode&&onlyOpen&&preferredFile!==currentPath()){
      preferredFile=currentPath()||''
      codeView.reset(preferredFile)
    }
    queue()
    review()
    if($('.scroll'))$('.scroll').scrollTop=offset
    if(hunk)returnFocus('hunk:'+hunk)
  }
}
const modal=$('#dialog')
const login=createClaudeLogin({
  el:$('#claude-login'),api,btn,icon,esc,iconize,
  setBusy:active=>{job=active?tr('Claude Code aanmelden'):'';topbar()},
  success:()=>{
    needsClaudeLogin=false
    explanations.clearLoginErrors()
    if(modal.open&&modal.querySelector(':scope > .claude-login-warning'))modal.close()
    if(doc){refreshExplanations();chat();if(provider==='claude')refreshChat()}
    if(modal.open)$('#validation').innerHTML=`<div class="success">${tr('Aangemeld bij Claude Code. Je kunt verder.')}</div>`
    else notice(tr('Aangemeld bij Claude Code. Je kunt verder.'))
  }
})
const launchPanel=projectPanel({api,btn,esc,icon,iconize,dialog,modal,notice,message,get:()=>({doc,active:workspace.active,agent:config.available[provider]?provider:null})})
const branches=gitPanel({btn,icon,esc,dialog,modal,run:runDesk,onSync:reply=>commits.outcome(reply),
  context:()=>({doc,provider}),open:root=>workspace.open(root,'HEAD',provider),
  reload:()=>openRepo(doc.root,'HEAD',true)})
const commits=commitPanel({api,btn,icon,esc,dialog,modal,run:runDesk,branches,notice,iconize,
  context:()=>({doc,provider,available:config.available[provider]}),
  reload:()=>openRepo(doc.root,'HEAD',true)})
setInterval(()=>{
  if(doc&&!doc.pull&&workspace.active&&!job&&!modal.open&&!document.hidden)commits.refresh()
},30000)
setInterval(()=>{
  if(doc&&!doc.pull&&workspace.active&&!job&&!modal.open&&!document.hidden&&storage.getItem('autoFetch:'+doc.root)==='1')commits.refresh(true)
},300000)
const desk=createDesk({message,
  get:()=>({doc,group:selected(),hunks:selected()?fileChunks(selected()):[],provider,available:config.available}),
  api,btn,icon,esc,dialog,close:()=>modal.close(),run:runDesk,notify:notice,
  sessionQuestions:()=>conversation.key===conversationKey()?conversation.messages.filter(m=>m.role==='user').map(m=>m.text).reverse():[],
  go:goToBlock,
  ask:n=>{
    goToBlock(n.hunk)
    if(!selected()?.ids.includes(n.hunk))return
    scope=fileChunks(selected()).find(h=>h.id===n.hunk)
    history=false
    if(!fill((n.line?n.path+' · '+n.side+tr(' regel ')+n.line+'\n':'')+n.text))return
    edit=!doc.pull&&n.type==='request'
    chat()
    $('#compose textarea')?.focus()
  },
  skipped:()=>doc.order.filter(i=>skippedItems.has(doc.groups[i].id)&&!doc.groups[i].done&&!doc.groups[i].blocked),
  resume:order=>{
    if(!order.length)return
    filter='';onlyOpen=false;guided=true;tab='code'
    for(const i of order)skippedItems.delete(doc.groups[i].id)
    choose(order[0])
  },
  begin:order=>{
    if(!order.length)return
    skippedItems.clear()
    guided=true;filter='';onlyOpen=false;tab='code'
    choose(order[0])
  }
})
function goToBlock(id){
  const i=doc.groups.findIndex(g=>g.ids.includes(id))
  const file=doc.files.find(f=>f.hunks.some(h=>h.id===id))
  if(i<0||!file)return notice(tr('Dit blok staat niet meer in de huidige diff.'))
  if(!visible().includes(i)||onlyOpen||filter){filter='';onlyOpen=false}
  tab='code'
  choose(i,file.path)
  codeView.jump(id)
}
async function runDesk(route,body,label){
  if(route==='assessment'||route==='second')return analyseReview(route,body,route==='second'?tr('Tweede review'):tr('Opdrachtcontrole'))
  const status=$('#validation')
  job=label
  topbar()
  const canStop=route==='quality'
  status.innerHTML='<div class="desk-progress">'+icon('loader-circle')+esc(label)+'…<span class="spacer"></span>'+(canStop?btn('stop',icon('square')+tr('Stop'),'outline'):'')+'</div>'
  iconize()
  try{
    const reply=await api(route,body)
    job=''
    if(reply?.groups){refs.clear();show(reply,null,true,true)}
    return reply
  }catch(error){
    if(error.code==='STALE_REVIEW')modal.close()
    throw error
  }finally{job='';topbar();status.replaceChildren()}
}
modal.addEventListener('cancel',e=>{if(job&&!awaiting&&modal.querySelector('.desk'))e.preventDefault()})
function dialog(title,content){
  modal.innerHTML=`<div class="dialogtitle"><h2 id="modal-title">${esc(title)}</h2>${ico('close','x',tr('Sluiten'))}</div>${content}<div id="validation" role="alert"></div>`
  if(!modal.open)modal.showModal()
  iconize()
}
function recentList(){
  const recents=config.recent.map((r,i)=>'<div class="row">'+btn('recent:'+i,icon('folder-git-2')+'<span><b>'+esc(short(r.root))+'</b><small>'+esc(r.root)+'</small></span>','option')+ico('forget:'+i,'x',tr('Uit recente projecten halen'))+'</div>').join('')
  return recents?`<section class="recents"><h3>${tr('Recent geopend')}</h3>`+recents+'</section>':''
}
function startPage(error=''){
  document.title=tr('Project openen · Trace')
  topbar()
  const view=$('#start')
  view.hidden=false
  view.innerHTML=`<div class="atlas" aria-hidden="true">${terrain()}</div>
    <div class="opener"><section class="welcome">
    <h1>${tr('Project openen')}</h1>
    <p>${tr('Kies een lokale Git-repository om wijzigingen te beoordelen.')}</p>
    <form id="open">
      ${btn('browse',icon('folder-open')+`${tr('Projectmap kiezen ')}<kbd>Ctrl+O</kbd>`,'primary')}
      ${btn('pulls',icon('git-pull-request')+tr('Pull request openen'),'outline')}
      <label for="path">${tr('Of plak het pad naar je repository')}</label>
      <div class="row"><input id="path" autocomplete="off" placeholder="C:\\Projects\\…" required spellcheck="false">
      <button class="outline" type="submit">${tr('Openen ')}${icon('arrow-right')}</button></div>
    </form>
    <div id="start-error" role="alert">${esc(error)}</div>
    ${recentList()}
    </section>
    <div class="availability"><span>${tr('Lokale tools')}</span>${['codex','claude'].map(p=>'<span title="'+(config.available[p]?tr('CLI geïnstalleerd. Aanmelding niet gecontroleerd.'):tr('CLI niet gevonden'))+'">'+icon(config.available[p]?'circle-check':'circle-dashed')+name(p)+(config.available[p]?'':tr(' niet gevonden'))+'</span>').join('')}</div>
    </div>`
  iconize()
}
function shortcuts(){
  const commands=[['Ctrl+O',tr('Projectmap kiezen')],['J / K',tr('Volgend of vorig zoekresultaat')],['1 / 2 / 3',tr('Impact, code of tests')],['F11',tr('Code schermvullend tonen of sluiten')],['Ctrl+Enter',tr('Huidig onderdeel goedkeuren')],['Ctrl+F',tr('Wijzigingen doorzoeken')],['R',tr('Vernieuwen')],['Shift+Enter',tr('Nieuwe regel in de chat')],['Esc',tr('Sluiten')]]
  commands.unshift(['Ctrl+T',tr('Nieuwe review')],['Ctrl+W',tr('Review sluiten')],['Ctrl+Tab',tr('Volgende review')],['Ctrl+Shift+Tab',tr('Vorige review')],['Ctrl+Shift+A',tr('Open reviews doorzoeken')])
  dialog(tr('Sneltoetsen'),'<dl class="bindings">'+commands.map(([key,label])=>'<div><dt>'+label+'</dt><dd><kbd>'+key+'</kbd></dd></div>').join('')+'</dl>')
}
function project(){
  if(!doc)return startPage()
  dialog(tr('Project openen'),`<form id="open"><label for="path">${tr('Lokale Git-repository')}</label>
    <div class="row"><input id="path" placeholder="${tr('Lokaal mappad')}" value="${doc.pull?'':esc(doc.root)}" required>${ico('browse','folder-open',tr('Bladeren'),'outline')}</div>
    <p>${tr('Open alleen projecten die je vertrouwt. Git-acties vragen een aparte bevestiging.')}</p>
    <div class="row"><button class="primary">${tr('Open project ')}${icon('arrow-right')}</button>${btn('openTab',icon('plus')+tr('In nieuw tabblad'),'outline')}</div></form>
    ${btn('pulls',icon('git-pull-request')+tr('Pull request openen'),'outline')}
    ${recentList()}`)
  $('#path').select()
}
async function browse(path){
  const selected=await api('pickFolder',{path})
  if(selected)await openRepo(selected)
}
let sessionGroups=[],sessionQuery=0
const folderStates=new Map(),searchStates=new Map()
const sessionState=()=>$('#find-session').value.trim()?searchStates:folderStates
function findSession(id){
  if(!id)return
  for(const group of sessionGroups){
    const match=group.sessions.find(item=>item.id===id)
    if(match)return match
  }
}
function renderSessions(focusIndex){
  const target=$('#sessions'),input=$('#find-session')
  if(!target||!input)return
  const offset=target.scrollTop
  const {html,total}=projectList(sessionGroups,input.value,doc.sessions[provider],sessionState(),{esc,icon})
  $('#session-count').textContent=count(total,tr('gesprek'),tr('gesprekken'))
  target.innerHTML=html||(input.value.trim()
    ?`<div class="emptybox">${tr('Geen gesprekken gevonden.')}`+btn('reset-search',tr('Zoekopdracht wissen'),'outline')+'</div>'
    :`<div class="emptybox">${tr('Geen actieve gesprekken gevonden. Kies Nieuwe sessie om te beginnen.')}</div>`)
  iconize()
  if(focusIndex!==undefined){
    target.scrollTop=offset
    target.querySelector('[data-act="sessionFolder:'+focusIndex+'"]')?.focus()
  }else{
    target.scrollTop=0
    if(!input.value.trim()){
      const current=target.querySelector('.project-folder:has(strong)')
      const active=target.querySelector('.linked')||current?.nextElementSibling.querySelector('.session-row,.empty-project')||current
      active?.scrollIntoView({block:'nearest'})
    }
  }
}
function toggleSessionFolder(i){
  const button=$('[data-act="sessionFolder:'+i+'"]')
  if(!button)return
  sessionState().set(i,button.getAttribute('aria-expanded')!=='true')
  renderSessions(i)
}
async function link(refresh=false){
  const seq=++sessionQuery,p=provider,ready=config.available[p]
  const term=refresh?$('#find-session')?.value||'':''
  sessionGroups=[]
  folderStates.clear()
  searchStates.clear()
  const choices=['codex','claude'].map(k=>`<button type="button" class="outline" aria-pressed="${k===p}" data-act="provider:${k}">${icon(k==='codex'?'square-terminal':'asterisk')}${name(k)}</button>`).join('')
  dialog(tr('Sessie kiezen'),`<section class="session-picker">
    <div class="row"><div class="providers" role="group" aria-label="${tr('Agent')}">${choices}</div><span class="spacer"></span>
      ${btn('new',icon('plus')+tr('Nieuwe sessie'),'outline','',!ready)}</div>
    <div class="row session-tools"><label class="search">${icon('search')}<input id="find-session" type="search" autocomplete="off" placeholder="${tr('Zoek op project, gesprek of branch')}" aria-label="${tr('Zoek op project, gesprek of branch')}" value="${esc(term)}" ${ready?'':'disabled'}></label>
      ${ico('refreshSessions','refresh-cw',tr('Sessies vernieuwen'))}</div>
    <div class="session-meta"><b>${tr('Projecten')}</b><span class="spacer"></span>${p==='claude'&&ready?loginButton():''}<span id="session-count" aria-live="polite"></span></div>
    <div id="sessions" aria-busy="${ready}">${ready?'<div class="loading" role="status">'+icon('loader-circle')+`${tr('Sessies ophalen…')}</div>`:'<div class="emptybox">'+name(p)+`${tr(' is niet geïnstalleerd.')}</div>`}</div>
    <div class="session-info" title="${esc(doc.root)}">${icon('folder-git-2')}<span>${tr('Werkmap ')}<b>${esc(doc.name)}</b></span><span class="spacer"></span>${tr('Koppelen verstuurt geen bericht.')}</div>
  </section><section id="confirm-session" hidden></section>`)
  if(!ready)return
  const target=$('#sessions')
  $('#find-session').focus()
  const valid=()=>seq===sessionQuery&&modal.open&&target===$('#sessions')&&provider===p
  try{
    const groups=await api('sessions')
    if(!valid())return
    sessionGroups=groups
    target.setAttribute('aria-busy','false')
    const linked=findSession(doc.sessions[p])
    if(linked&&doc.sessionLabels?.[p]!==linked.label){
      doc.sessionLabels={...doc.sessionLabels,[p]:linked.label}
      chat()
    }
    renderSessions()
  }catch(error){
    if(!valid())return
    target.setAttribute('aria-busy','false')
    target.innerHTML=`<div class="emptybox session-error"><b>${tr('Sessies ophalen mislukt')}</b><span>`+esc(error.message)+'</span>'+btn('refreshSessions',icon('refresh-cw')+tr('Opnieuw proberen'),'outline')+'</div>'
    iconize()
  }
}
function backToSessions(id){
  $('#confirm-session').hidden=true
  $('.session-picker').hidden=false
  $('#validation').textContent=''
  returnFocus('session:'+id)
}
async function saveLink(session,confirmExternal=false){
  if(busy())return
  const item=findSession(session)
  if(session&&!item)return
  if(item?.external&&!confirmExternal){
    const panel=$('#confirm-session')
    $('.session-picker').hidden=true
    panel.hidden=false
    panel.innerHTML=`<h3>${tr('Gesprek uit een andere map koppelen?')}</h3>
      <p><b>${esc(item.label)}</b><br>${esc(item.cwd)}</p>
      <p>${tr('Je volgende vragen en codefragmenten komen in dat gesprek terecht. Trace blijft werken in ')}<b>${esc(doc.root)}</b>.</p>
      <div class="row">${btn('backToSessions:'+item.id,tr('Terug'),'outline')}${btn('confirmSession:'+item.id,tr('Gesprek koppelen'),'primary')}</div>`
    panel.querySelector('button').focus()
    return
  }
  const target=$('#sessions')
  ++sessionQuery
  job=tr('Koppelen')
  try{
    if(item){
      $('#validation').innerHTML='<span class="running">'+icon('loader-circle')+`${tr('Gesprek controleren…')}</span>`
      iconize()
    }
    const reply=await api('link',{session,confirmExternal,allowBusy:true,reviewMode:'auto'})
    if(target===$('#sessions'))modal.close()
    edit=false;history=false;job=''
    refs.clear()
    show(reply,null,true,true)
    notice(item?tr('Gekoppeld · ')+item.label:tr('Je volgende vraag start een nieuwe sessie.'))
  }catch(error){
    if(error.code==='SESSION_UNAVAILABLE'&&target===$('#sessions')&&modal.open){
      for(const group of sessionGroups)group.sessions=group.sessions.filter(row=>row.id!==session)
      sessionGroups=sessionGroups.filter(group=>group.sessions.length)
      folderStates.clear()
      searchStates.clear()
      $('#confirm-session').hidden=true
      $('.session-picker').hidden=false
      renderSessions()
      $('#find-session').focus()
    }
    throw error
  }finally{job=''}
}
function plan(){
  dialog(tr('Groepeer met AI'),`<p>${name(provider)}${tr(' ontvangt de leesbare diffblokken via je lokale CLI. De agent kan projectcode raadplegen. De analyse kan gebruikskosten meebrengen.')}</p>
    <form id="plan"><label for="goal">${tr('Wat was je oorspronkelijke opdracht?')}</label><textarea rows="4" id="goal" maxlength="1800" placeholder="${tr('Beschrijf de beoogde wijziging en wat behouden moet blijven.')}">${esc(doc.goal)}</textarea>
    <p>${tr('Je bestaande goedkeuringen blijven gekoppeld aan de code.')}</p>
    <button class="primary">${icon('layers-2')}${tr(' Start analyse')}</button> ${doc.hasPlan?btn('toggle',doc.ai?tr('Lokale indeling'):tr('Vorige AI-indeling'),'outline'):''}</form>`)
}
function base(){
  dialog(tr('Vergelijkingsbasis'),`<form id="base"><label for="branch">${tr('Vergelijk je werkmap met')}</label>
    <select id="branch">${[['HEAD',tr('HEAD · staged + lokaal')],[':index',tr('Index · alleen niet-gestaged')],...doc.refs.map(r=>[r,r])].map(([v,l])=>`<option value="${esc(v)}" ${doc.base===v?'selected':''}>${esc(l)}</option>`).join('')}</select>
    <p>${tr('Bij een branch begint de vergelijking bij de gemeenschappelijke voorouder. Lokale en nieuwe bestanden tellen mee.')}</p>
    <button class="primary">${tr('Vergelijken')}</button></form>`)
}
function fill(text){
  const existing=drafts.get(draftKey())||''
  const content=existing.trim()?existing.trimEnd()+'\n\n'+text:text
  if(content.length>8000){notice(tr('Er is te weinig ruimte voor deze tekst. Je concept is bewaard.'),true);return false}
  drafts.set(draftKey(),content)
  edit=false
  revealChat()
  chat()
  const field=$('#compose textarea')
  field.focus()
  field.setSelectionRange(content.length,content.length)
  if(existing.trim())notice(tr('Suggestie toegevoegd aan je concept in de modus Vragen.'))
  return true
}
function revealChat(){
  codeView.screen(false)
  document.body.classList.remove('hide-chat','list-open')
  document.body.classList.add('chat-open')
}
function refreshExplanations(token){
  let changed=false
  if(!doc)return
  const hunks=new Map(doc.files.flatMap(f=>f.hunks.map(h=>[h.id,h])))
  for(const slot of document.querySelectorAll('.why-slot')){
    const key=slot.dataset.why
    if(token&&key!==token)continue
    slot.innerHTML=explanations.body(key)
    const lines=slot.parentElement.querySelector(':scope > .annotated-lines')
    if(!lines||key==='all')continue
    if(!lines.querySelector('.line-note')&&!slot.querySelector('.explanation'))continue
    changed=true
    const h=hunks.get(key)
    if(!h)continue
    const layout=lines.dataset.layout
    lines.innerHTML=layout==='preview'?renderLines(h,true):codeRenderer(esc,layout==='split').changes(h,explanations.inline(key))
  }
  if(changed)codeView.refreshMarks()
  iconize()
}
function revealExplanation(token){
  refreshExplanations(token)
  const slot=$('[data-why="'+CSS.escape(token)+'"]'),scroll=$('.scroll')
  if(!slot||!scroll)return
  const gap=slot.getBoundingClientRect().top-scroll.getBoundingClientRect().top
  const inset=($('.code-tools')?.offsetHeight||0)+12
  if(gap<inset||gap>scroll.clientHeight*.46)scroll.scrollTop+=gap-inset
}
function reviewItem(){
  if(activeFolder===undefined)return selected()
  return {...folderSelection(treeData(),doc,activeFolder,onlyOpen),id:'folder:'+activeFolder}
}
function showFolderVisual(folder){
  if(activeFolder===undefined){
    previousTab=tab
    if(!['diagram','visuals'].includes(tab))tab='visuals'
  }
  activeFolder=folder
  at=-1
  resetFocus()
  document.body.classList.remove('list-open')
  queue();review();chat()
  returnFocus('tab:'+tab)
}
function folderReview(mobile){
  const group=reviewItem()
  const summary=tr('Zichtbare wijzigingen inclusief submappen')+' · '+files(group.paths.length)+' · '+blocks(group.ids.length)+
    (onlyOpen?' · '+tr('Alleen open wijzigingen'):'')+(filter.trim()?' · '+esc(filter):'')+
    (group.skipped?' · '+tr('Overgeslagen blokken')+' '+fmt(group.skipped):'')
  $('#review').innerHTML=`<div class="scroll">${mobile}
    <section class="heading"><span class="kicker">${tr('Mappen')}</span>
      <h1>/${esc(activeFolder)}</h1><p class="folder-summary muted">${summary}</p>
    </section>
    <nav aria-label="${tr('Mappen')}">${navigation(visualTabs(group))}</nav>
    <div class="panel"></div></div>`
  panel()
}
function refreshDiagram(id){
  const g=reviewItem()
  if(g?.id!==id)return
  const button=$('[data-act="tab:diagram"]')
  if(button)button.innerHTML=icon('workflow')+diagramLabel(g)
  if(tab==='diagram')panel()
  else iconize()
}
async function requestFolderVisual(folder){
  if(!config.available[provider])throw Error(name(provider)+tr(' is niet geïnstalleerd. Kies een beschikbare agent.'))
  const key='visual:folder:'+folder
  if(activeAnalysis(key))return
  const task=startAnalysis(key,tr('Diagram maken')+' · /'+folder)
  try{
    const group=reviewItem()
    refreshDiagram(group.id)
    if(!group.ids.length)return
    const {visual}=await api('explain',{visual:true,folder,folderIds:group.ids,onlyOpen,taskId:task.id})
    if(task.context!==contextKey())return
    doc.folderVisuals=[visual,...(doc.folderVisuals||[]).filter(v=>v.folder!==folder)]
    if(activeFolder!==folder||tab!=='diagram')notice(tr('Diagram')+' · /'+folder+' · '+tr('Klaar'))
  }finally{
    finishAnalysis(task)
    if(task.context===contextKey())refreshDiagram('folder:'+folder)
  }
}
async function requestVisual(){
  const group=selected()
  if(!group||group.blocked)return
  if(!config.available[provider])return notice(name(provider)+tr(' is niet geïnstalleerd. Kies een beschikbare agent.'),true)
  const key='visual:'+group.id
  if(activeAnalysis(key))return
  const task=startAnalysis(key,tr('Diagram maken')+' · '+groupTitle(group))
  refreshDiagram(group.id)
  try{
    const reply=await api('explain',{id:group.id,visual:true,taskId:task.id})
    if(task.context!==contextKey())return
    const current=doc.groups.find(g=>g.id===group.id)
    if(current)current.visual=reply.visual
    if(selected()?.id!==group.id||tab!=='diagram')notice(tr('Diagram')+' · '+groupTitle(group)+' · '+tr('Klaar'))
  }finally{
    finishAnalysis(task)
    if(task.context===contextKey())refreshDiagram(group.id)
  }
}
async function explain(token){
  const target=explanationTarget(doc,selected(),token)
  if(!target)return
  const previous=explanations.get(target)
  if(previous?.loading)return
  if(previous?.answer){
    previous.hidden=false
    revealExplanation(token)
    return
  }
  const moves=splitFor(doc,target)
  if(moves){
    if(!target.hunk&&document.querySelector('[data-why="'+CSS.escape(target.group.ids[0])+'"]'))return explain(target.group.ids[0])
    explanations.save(target,{answer:splitAnswer(moves)})
    revealExplanation(token)
    return
  }
  if(!config.available[provider]){
    explanations.save(target,{error:name(provider)+tr(' is niet geïnstalleerd. Kies een beschikbare agent.')})
    revealExplanation(token)
    return
  }
  const {group,hunk}=target
  const key=explanations.key(target)
  const task=startAnalysis(key,tr('Uitleg ophalen')+' · '+groupTitle(group))
  explanations.save(target,{loading:true,taskId:task.id})
  revealExplanation(token)
  try{
    const reply=await api('explain',{id:group.id,hunk,taskId:task.id})
    explanations.save(target,{answer:reply.explanation},key)
    if(task.context!==contextKey())return
    if(selected()?.id!==group.id&&(!hunk||!$('[data-why="'+CSS.escape(token)+'"]')))notice(tr('Uitleg beschikbaar · ')+groupTitle(group))
  }catch(error){
    if(error.code==='STALE_REVIEW'){
      explanations.remove(target,key)
      if(task.context===contextKey())refresh.reject()
    }else explanations.save(target,{error:error.message,login:error.code==='CLAUDE_AUTH_REQUIRED'},key)
  }finally{
    finishAnalysis(task)
    refreshExplanations()
  }
}
function useExplanation(action,token){
  const target=explanationTarget(doc,selected(),token)
  if(!target)return
  const note=explanations.get(target)
  if(!note||note.hidden)return
  if(action==='hideExplanation'){
    note.hidden=true
    refreshExplanations(token)
    returnFocus('explain:'+token)
    return
  }
  if(!note.answer)return
  const {group,hunk}=target
  if(group.id!==selected()?.id){
    const index=doc.groups.indexOf(group)
    if(!visible().includes(index)){filter='';onlyOpen=false}
    choose(index)
  }
  if(action==='acceptExplanation'){
    if(target.done)return
    return hunk?approve(hunk):requestApproval()
  }
  scope=hunk?fileChunks(group).find(h=>h.id===hunk):null
  if(hunk&&!scope)return
  edit=!doc.pull&&action==='editExplanation'
  history=false
  revealChat()
  chat()
  $('#compose textarea').focus()
}
async function runChat(params){
  if(busy())return
  const before=selected(),key=draftKey()
  awaiting={key,chatId:crypto.randomUUID(),question:params.question,session:conversationKey()}
  drafts.delete(key)
  job=tr('Agent bezig')
  modal.close();topbar();chat()
  try{
    const reply=await api('chat',{...params,chatId:awaiting.chatId,hunk:scope?.id,withoutDiff:!selected()||selected().blocked,
      reviewMode:!doc.sessions[provider]?'auto':doc.scope?.mode||'all'})
    const current=selected(),prefer=reply.groups.find(g=>g.id===current?.id)||reply.groups.find(g=>g.paths.some(p=>current?.paths.includes(p)))
    const changed=reply.revision!==doc.revision
    bindDrafts(drafts,doc,reply,provider)
    awaiting=null
    job='';edit=false;refs.clear()
    show(reply,prefer?.id,true)
    const recent=reply.messages.at(-1)
    if(recent&&recent.session===doc.sessions[provider]&&recent.assistantId&&!conversation.messages.some(m=>m.id===recent.assistantId)){
      conversation.delivered=recent
      updateTranscript()
    }
    if(conversation.checked)refreshChat()
    if(changed&&before?.id===current?.id&&prefer&&selected()){tab='code';review()}
    notice(changed?tr('Code gewijzigd · controleer de nieuwe diff'):tr('Antwoord ontvangen'))
  }catch(e){
    if(awaiting&&!drafts.get(key))drafts.set(key,awaiting.question)
    awaiting=null;job='';topbar();chat()
    if(params.edit&&!['STALE_REVIEW','CLAUDE_AUTH_REQUIRED'].includes(e.code))try{await openRepo(doc.root,doc.base,true)}catch{}
    throw e
  }
}
async function steerChat(active,question){
  active.steering=true
  try{
    await api('steer',{chatId:active.chatId,question})
    if(drafts.get(active.key)?.trim()===question)drafts.delete(active.key)
    if(awaiting===active){
      active.question+='\n\n'+question
      chat()
      $('#compose textarea')?.focus()
    }
  }finally{active.steering=false}
}
function send(){
  const question=$('#compose textarea').value.trim()
  if(!question||history)return
  if(!doc.pull&&!edit&&/^\/project(?:\s|$)/.test(question)){
    drafts.delete(draftKey())
    $('#compose textarea').value=''
    workspace.draft(hasDraft())
    return launchPanel.command(question)
  }
  if(job){
    const active=awaiting
    if(!active||active.steering||provider!=='codex'||active.key!==draftKey()||active.session!==conversationKey())return
    if(edit){
      dialog(tr('Aanpassing laten uitvoeren'),'<p>'+esc(doc.root)+'</p><blockquote>'+esc(question)+'</blockquote>'+btn('confirmSteer',tr('Bijsturen'),'primary')+btn('close',tr('Annuleren'),'ghost'))
      return
    }
    return steerChat(active,question)
  }
  if(conversation.busy&&edit)return
  if(!config.available[provider]||!doc.sessions[provider]&&(!selected()||selected().blocked))return
  if(edit){
    dialog(tr('Aanpassing laten uitvoeren'),`<p>${name(provider)}${tr(' mag bestanden wijzigen in ')}<b>${esc(doc.root)}</b>. De opdracht kan ook andere onderdelen raken. Trace leest de wijzigingen daarna opnieuw in.</p>
    <p><b>${esc(selected()?.title||tr('Zonder diff'))}</b><br>${esc(scopeLabel())}</p><blockquote>${esc(question)}</blockquote>${btn('confirmEdit',tr('Aanpassing uitvoeren'),'primary')+btn('close',tr('Annuleren'),'ghost')}`)
  }else return runChat({question,edit:false})
}

async function act(action,source){
  const [a,k]=action.split(':'),i=Number(k)
  if(login.open){
    if(a==='loginCancel')return login.cancel('cancel')
    if(a==='loginWindow')return login.cancel('window')
    if(a==='claudeLogin')return login.begin()
    return
  }
  if(a==='confirmSteer'&&awaiting&&edit&&modal.open){
    modal.close()
    return steerChat(awaiting,$('#compose textarea').value.trim())
  }
  if(a==='copyCode'){
    await navigator.clipboard.writeText(source.closest('.ai-code').querySelector('pre').textContent)
    source.textContent=tr('Code gekopieerd')
    setTimeout(()=>source.textContent=tr('Kopiëren'),1800)
    return
  }
  if(a==='launch')return launchPanel.action(k,action.split(':')[2])
  if(job===tr('Controleren')&&['approve','approveFile','hunk','confirmGroup','acceptExplanation','next'].includes(a))return
  if(a==='tasks')return taskList()
  if(a==='stopTask')return api('stop',{taskId:k})
  if(a==='stopPull')return api('stopPull')
  const duringChat=awaiting&&(['visual','requestScreenshots','previewLogin','dirVisual','makeDirVisual','explain','hideExplanation','plan'].includes(a)||
    a==='desk'&&['home','assessment','second','audit'].includes(k))
  if(job&&!duringChat&&!['stop','theme','chat','queue','close','tab','node','page','history','pick','folder','file','part','queueMode'].includes(a))return busy()
  if(doc?.pull&&['confirmEdit','editExplanation'].includes(a))return notice(tr('Pull requests zijn alleen-lezen in Trace.'),true)
  if(a==='commit'&&doc&&!doc.pull)return commits.action(k)
  if(a==='git'&&doc&&!doc.pull)return branches(action.slice(4))
  if(a==='desk')return desk.action(action.slice(5))
  if(a==='guideOff'){guided=false;queue();return}
  if(a==='close'&&job&&!awaiting&&modal.querySelector('.desk'))return
  switch(a){
    case 'allChanges':return changeReview('all')
    case 'uncertain':return changeReview(({last:'uncertainLast',session:'uncertainSession',uncertainLast:'last',uncertainSession:'session'})[doc.scope.mode])
    case 'claudeLogin':return login.begin()
    case 'keys':return shortcuts()
    case 'open':return project()
    case 'pulls':return pickPull({api,doc,dialog,modal,esc,icon,iconize,recent:config.recent[0],
      open:url=>doc?workspace.open(url,'HEAD',provider):openRepo(url).catch(report)})
    case 'pullInfo':return dialog(tr('PR-details'),pullInfo(doc.pull,{esc,icon,btn}))
    case 'refreshPull':modal.close();return openRepo(doc.pull.url,doc.base,true)
    case 'openTab':{
      const path=$('#path').value.trim().replace(/^"(.*)"$/,'$1')
      if(!path)return $('#path').reportValidity()
      const target=/^https:\/\//i.test(path)?(await api('pullList',{url:path})).url:path
      if(!target)throw Error(tr('Plak de volledige link naar een pull request.'))
      modal.close();workspace.open(target,path===doc.root?doc.base:'HEAD',provider)
      break
    }
    case 'recent':return openRepo(config.recent[i].root,config.recent[i].base)
    case 'forget':config.recent=await api('forget',{path:config.recent[i].root});return project()
    case 'browse':return browse($('#path').value.trim()||undefined)
    case 'close':modal.close();break
    case 'reload':return openRepo(doc.root,doc.base,true)
    case 'base':return doc.pull?act('pullInfo'):base()
    case 'theme':mode=mode==='light'?'dark':'light';storage.theme=mode;setTheme();workspace.theme(mode);topbar();break
    case 'chat':
      if(matchMedia('(max-width: 1180px)').matches){
        document.body.classList.remove('list-open')
        document.body.classList.toggle('chat-open')
      }
      else document.body.classList.toggle('hide-chat')
      break
    case 'queue':document.body.classList.remove('chat-open');document.body.classList.toggle('list-open');break
    case 'queueMode':{
      if(activeFolder!==undefined&&k==='groups'){
        activeFolder=undefined
        tab=previousTab
        treeMode=false
        at=visible()[0]??-1
        review();chat()
      }
      treeMode=k==='files'
      storage.queueMode=k
      if(treeMode&&at>=0&&!visible().includes(at)){filter='';onlyOpen=false}
      queue()
      updateNextButton()
      returnFocus(action)
      break
    }
    case 'dirVisual':return showFolderVisual(decodeURIComponent(k))
    case 'makeDirVisual':return requestFolderVisual(decodeURIComponent(k))
    case 'folder':{
      const path=decodeURIComponent(k),set=folded()
      if(set.has(path))set.delete(path)
      else set.add(path)
      const offset=$('#items').scrollTop
      items()
      $('#items').scrollTop=offset
      returnFocus(action)
      break
    }
    case 'file':case 'part':{
      const [fileIndex,groupIndex]=k.split('/').map(Number)
      const file=treeData().files.get(fileIndex)
      if(!file)return
      const group=a==='file'?fileChoice(file,at):groupIndex
      if(file.entries.some(p=>p.index===group))choose(group,file.path)
      returnFocus(action)
      break
    }
    case 'only':onlyOpen=!onlyOpen;queue();syncSelection();returnFocus('only');break
    case 'clearFilters':onlyOpen=false;filter='';queue();syncSelection();break
    case 'pick':choose(i);break
    case 'delta':choose(i);tab='code';review();document.body.classList.remove('chat-open');break
    case 'tab':tab=k;document.body.classList.remove('chat-open');review();returnFocus(action);break
    case 'code':return codeView.action(k)
    case 'node':node=i;panel();returnFocus(action);break
    case 'page':{
      const count=groupRefs(evidence(selected()).hits)[symbolIndex].items.length
      node=(Math.floor(node/3)+i+Math.ceil(count/3))%Math.ceil(count/3)*3;panel();break
    }
    case 'next':return skipItem()
    case 'reviewOnly':case 'stageReviewed':{
      const request=pendingReview
      pendingReview=null
      modal.close()
      if(!request||request.before!==doc||request.group!==selected()?.id)return refresh.reject()
      const stage=a==='stageReviewed'
      if(stage&&!request.token)return
      return approve(request.hunk,request.file,stage,stage?request.token:undefined)
    }
    case 'requestScreenshots':return screenshots.request()
    case 'previewLogin':return screenshots.login(k)
    case 'zoom':return screenshots.zoom(k)
    case 'visual':return requestVisual()
    case 'explain':return explain(k)
    case 'hideExplanation':case 'askExplanation':case 'editExplanation':case 'acceptExplanation':
      return useExplanation(a,k)
    case 'approve':return requestApproval()
    case 'confirmGroup':modal.close();return approve()
    case 'approveFile':{
      const file=$('#file-approval')?.file
      if(file?.complete)return approve(undefined,file)
      break
    }
    case 'hunk':return approve(k)
    case 'scope':history=false;scope=fileChunks(selected()).find(h=>h.id===k);revealChat();chat();$('#compose textarea').focus();break
    case 'unscope':scope=null;chat();break
    case 'sessions':return link()
    case 'provider':{
      const previous=provider
      provider=k;history=false;edit=false
      try{await changeReview('auto');storage.provider=k}
      catch(error){provider=previous;paint();throw error}
      return link()
    }
    case 'refreshSessions':return link(true)
    case 'reset-search':$('#find-session').value='';renderSessions();$('#find-session').focus();break
    case 'session':return saveLink(k)
    case 'sessionFolder':return toggleSessionFolder(i)
    case 'backToSessions':return backToSessions(k)
    case 'confirmSession':return saveLink(k,true)
    case 'new':return saveLink('')
    case 'plan':return plan()
    case 'toggle':{
      modal.close()
      job=tr('Indeling aanpassen')
      try{
        const reply=await api('toggle',{ai:!doc.ai})
        job=''
        show(reply)
      }finally{job=''}
      break
    }
    case 'recoverDraft':{
      const old=recoverableDraft(drafts,doc,provider)
      if(old&&fill(old.text)){
        drafts.delete(old.key)
        if(!recoverableDraft(drafts,doc,provider))$('[data-act="recoverDraft"]')?.remove()
        notice(tr('Concept teruggezet. Controleer of de selectie nog klopt.'))
      }
      break
    }
    case 'sessionView':history=false;chat();refreshChat();break
    case 'reviewView':history=true;chat();break
    case 'older':return loadConversation(false,true)
    case 'reloadConversation':return refreshChat()
    case 'openSession':return api('openSession')
    case 'backMessage':return backToMessage()
    case 'copyLink':
      await navigator.clipboard.writeText(source.dataset.url)
      return notice(tr('Link gekopieerd'))
    case 'previewImage':{
      const {src}=await api('chatImage',{path:source.dataset.url})
      const image=new Image()
      image.alt=source.textContent
      image.src=src
      source.replaceChildren(image)
      return
    }
    case 'conversationFile':return jumpFromConversation(null,source?.closest('[data-message]')?.dataset.message,i)
    case 'conversationDiff':return jumpFromConversation(k,source?.closest('[data-message]')?.dataset.message)
    case 'mode':edit=!doc.pull&&!!i;chat();$('#compose textarea').focus();break
    case 'confirmEdit':return runChat({question:$('#compose textarea').value.trim(),edit:true})
    case 'askRemoval':return fill(tr('Welke aanroepers gebruiken dit nog?'))
    case 'askTests':return fill(tr('Welke tests ontbreken voor deze wijziging? Geef concrete testgevallen.'))
    case 'askImpact':return fill(tr('Waar heeft deze wijziging nog invloed op? Toon de relevante aanroepen en mogelijke neveneffecten.'))
    case 'stop':return api('stop')
  }
}
function report(e){
  if(e.code==='CLAUDE_AUTH_REQUIRED'){
    if(doc&&provider==='claude')chat()
    if(modal.open)$('#validation').innerHTML=loginWarning()
    else if(provider!=='claude'||$('#chat').offsetWidth===0)dialog(tr('Aanmelding verlopen'),loginWarning())
    iconize()
    return
  }
  if(!doc&&$('#start-error')){$('#start-error').textContent=e.message;return}
  if(doc&&e.code==='STALE_REVIEW'&&!modal.open)return refresh.reject()
  if(modal.open)$('#validation').textContent=e.message
  else notice(e.message,true)
}
document.addEventListener('click',e=>{
  const button=e.target.closest('[data-act]')
  if(button&&!button.dataset.act.startsWith('askLine:'))act(button.dataset.act,button).catch(report)
})
document.addEventListener('input',e=>{
  if(e.target.matches('#compose textarea')){
    const submit=$('#compose button[type="submit"]')
    if(submit&&!job&&!doc.pull&&!edit)submit.disabled=!/^\/project(?:\s|$)/.test(e.target.value.trim())&&(!config.available[provider]||!doc.sessions[provider]&&(!selected()||selected().blocked))
    if(e.target.value)drafts.set(draftKey(),e.target.value)
    else drafts.delete(draftKey())
    workspace.draft(hasDraft())
  }
  if(e.target.id==='filter'){filter=e.target.value;searchCollapsed.clear();syncSelection()}
  if(e.target.id==='find-session'&&$('#sessions')?.getAttribute('aria-busy')==='false'&&!$('.session-error')){
    searchStates.clear()
    renderSessions()
  }
})
document.addEventListener('change',e=>{
  if(e.target.id==='language'){
    if(job){e.target.value=language;busy();return}
    switchLanguage(e.target.value)
    return
  }
  if(e.target.id==='review-scope')return changeReview(e.target.value).catch(report)
  if(e.target.id==='code-file')codeView.action('file',Number(e.target.value))
  if(e.target.id==='symbol'){
    symbolIndex=Number(e.target.value);node=0
    const g=selected(),symbol=groupRefs(evidence(g).hits)[symbolIndex]?.symbol
    const h=pickPreview(fileChunks(g),doc.approved,symbol)
    if(h&&preferredFile!==h.path){setCurrentFile(h.path);codeView.reset(h.path)}
    panel();$('#symbol')?.focus()
  }
})
document.addEventListener('keydown',workspace.keyboard,true)
document.addEventListener('keydown',e=>{
  if(login.open||$('.line-question:popover-open')||$('.launch-menu:popover-open'))return
  if(modal.open&&$('.session-picker:not([hidden])')&&!e.isComposing){
    if(e.ctrlKey&&e.key.toLowerCase()==='f'){e.preventDefault();$('#find-session').select();return}
    const input=e.target.id==='find-session'
    if(input||e.target.matches('.session-row,.project-folder')){
      const rows=[...document.querySelectorAll('#sessions button:not(:disabled)')]
      if(input&&e.key==='Enter'){e.preventDefault();$('#sessions .session-row:not(:disabled)')?.click();return}
      if(!input&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){
        e.preventDefault()
        const folder=e.target.closest('.session-group').querySelector('.project-folder')
        if(e.target!==folder){if(e.key==='ArrowLeft')folder.focus()}
        else if((folder.getAttribute('aria-expanded')==='true')===(e.key==='ArrowLeft'))folder.click()
        else if(e.key==='ArrowRight')folder.nextElementSibling.querySelector('button:not(:disabled)')?.focus()
        return
      }
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        e.preventDefault()
        const cursor=rows.indexOf(e.target)
        if(e.key==='ArrowDown')rows[Math.min(cursor+1,rows.length-1)]?.focus()
        else if(cursor<=0)$('#find-session').focus()
        else rows[cursor-1].focus()
        return
      }
    }
  }
  if(!modal.open&&e.key==='Escape'&&codeView.expanded){
    e.preventDefault();codeView.screen(false);return
  }
  if(!modal.open&&e.key==='F11'&&selected()&&!selected().blocked){
    e.preventDefault()
    if(e.repeat)return
    if(tab!=='code'){tab='code';review()}
    codeView.screen(!codeView.expanded)
    return
  }
  if(!modal.open&&e.ctrlKey&&e.key.toLowerCase()==='f'&&$('#filter')){
    codeView.screen(false)
    e.preventDefault();document.body.classList.remove('chat-open');if(matchMedia('(max-width: 800px)').matches)document.body.classList.add('list-open');$('#filter').select();return
  }
  if(e.key==='?'&&!modal.open&&!e.target.matches('input,textarea,select')){shortcuts();return}
  if(e.ctrlKey&&e.key.toLowerCase()==='o'&&!modal.open&&!job){
    e.preventDefault();browse(doc?.root).catch(report);return
  }
  if(e.key==='Escape'&&!modal.open)document.body.classList.remove('chat-open','list-open')
  if(e.target.matches('#compose textarea')&&e.key==='Enter'&&!e.shiftKey&&!e.isComposing){
    e.preventDefault();$('#compose').requestSubmit();return
  }
  if(modal.open||e.target.matches('input, textarea, select')||job||!doc)return
  if(e.key==='Enter'&&e.ctrlKey&&selected()&&!selected().done&&!selected().blocked){
    e.preventDefault()
    requestApproval().catch(report)
    return
  }
  if(e.ctrlKey||e.altKey||e.metaKey)return
  if(e.key==='j'||e.key==='k')choose(moveIndex(visible(),at,e.key==='j'?1:-1))
  if(['1','2','3'].includes(e.key)&&selected())act('tab:'+['impact','code','tests'][Number(e.key)-1]).catch(report)
  if(e.key==='r')act('reload').catch(report)
})
document.addEventListener('submit',e=>{
  e.preventDefault()
  const handlers={
    open:()=>openRepo($('#path').value.trim()),
    base:()=>openRepo(doc.root,$('#branch').value),
    compose:send,
    plan:()=>analyseReview('plan',{goal:$('#goal').value},tr('AI-analyse'))
  }
  Promise.resolve().then(handlers[e.target.id]).catch(report)
})
function pageLanguage(){
  document.documentElement.lang=language
  for(const [id,key] of [['queue','Wijzigingen'],['review','Review'],['chat','Assistent']]){
    $('#'+id).setAttribute('aria-label',tr(key))
  }
  $('#stale').textContent=tr('Automatisch vernieuwen mislukt · Opnieuw proberen')
}
function switchLanguage(code,focus=true){
  if(language===code||!setLanguage(code))return
  pageLanguage()
  treeCache=undefined
  $('#notice').hidden=true
  if(doc){
    const stale=!$('#stale').hidden
    show(doc,null,true,true)
    $('#stale').hidden=!stale
  }else if(config){
    const path=$('#path')?.value
    startPage()
    if(path)$('#path').value=path
  }
  if(focus)$('#language')?.focus({preventScroll:true})
}
function syncLanguage(){
  if(!job&&!modal.open&&!login.open)switchLanguage(readLanguage(),false)
}
window.addEventListener('storage',e=>{if(e.key==='trace.language')syncLanguage()})
modal.addEventListener('close',syncLanguage)
window.addEventListener('focus',syncLanguage)
async function init(){
  pageLanguage()
  config=await api('init')
  const boot=workspace.boot
  if(boot.provider)provider=boot.provider
  if(!config.available[provider]&&config.available.claude)provider='claude'
  const last=config.recent[0]
  if(boot.root||boot.initial&&last){
    try{return await openRepo(boot.root||last.root,boot.base||last?.base||'HEAD',false,false,boot)}
    catch(e){return startPage(e.message)}
  }
  startPage()
}
const refresh=createRefresh({
  current:()=>doc,
  paused:()=>!workspace.active||!!job||modal.open||document.hidden,
  check:async background=>(await api('check',{background})).stale,
  reload:(before,interrupted)=>openRepo(before.root,before.base,true,interrupted),
  fresh:()=>$('#stale').hidden=true,
  failed:error=>{
    $('#stale').hidden=false
    $('#stale').title=error.message
  }
})
init().catch(report)
setInterval(()=>refresh.poll(),2000)
setInterval(()=>{if(workspace.active&&!document.hidden&&!job&&!modal.open)loadConversation()},4000)
window.addEventListener('focus',refreshChat)
window.addEventListener('focus',()=>{
  if(!job&&modal.open&&$('.session-picker:not([hidden]) #sessions[aria-busy="false"]'))link(true).catch(report)
})
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshChat()})
window.addEventListener('focus',()=>refresh.poll(true))
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh.poll(true)})
