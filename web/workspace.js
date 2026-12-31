import {tr,language,locale,setLanguage} from './i18n.js'
import {createRouter,tabName,summary,shortcut,restoreTabs,saveTabs} from './tabs.js'

const $=q=>document.querySelector(q)
const bar=$('#tabs'),pages=$('#pages'),dialog=$('#tab-dialog'),form=$('#tab-form')
const native=window.traceDesktop||window.chrome.webview,storeKey='trace.openReviews.v1'
const tabs=[]
let active,dragging,timer,saved=''
document.documentElement.dataset.theme=localStorage.theme||'light'

function persist(){
  const raw=saveTabs(tabs,active)
  if(raw===saved)return
  try{localStorage.setItem(storeKey,raw);saved=raw}
  catch{notice(tr('De open reviews konden niet worden bewaard.'))}
}
function notice(text){
  clearTimeout(timer)
  $('#feedback').textContent=text
  $('#feedback').hidden=false
  timer=setTimeout(()=>$('#feedback').hidden=true,3600)
}
function node(tag,cls,text){
  const n=document.createElement(tag)
  n.className=cls
  if(text)n.textContent=text
  return n
}
function button(text,cls,action){
  const b=node('button',cls,text)
  b.type='button'
  b.onclick=action
  return b
}
function status(t){
  if(t.saving)return ['busy',tr('Bezig')]
  if(t.result==='error')return ['error',tr('Opdracht mislukt')]
  if(t.result==='done')return ['done',tr('Opdracht klaar')]
  if(t.dirty)return ['draft',tr('Onverstuurd concept')]
  if(t.complete)return ['complete',tr('Review afgerond')]
  return ['','']
}
function caption(t){
  const name=tabName(t)
  if(t.alias||!t.root||tabs.filter(other=>tabName(other)===name).length<2)return name
  const same=tabs.filter(other=>tabName(other)===name)
  if(t.session&&same.every(other=>other===t||other.session!==t.session))return t.session+' · '+name
  if(t.base&&same.every(other=>other===t||other.base!==t.base))return (t.base===':index'?'Index':t.base)+' · '+name
  return (same.indexOf(t)+1)+' · '+name
}
function paint(t){
  if(t.closed)return
  const title=caption(t),[kind,label]=status(t)
  t.el.classList.toggle('current',t.active)
  t.pick.setAttribute('aria-selected',t.active)
  t.pick.tabIndex=t.active?0:-1
  t.pick.title=[title,label,summary(t),tr('Dubbelklik om te hernoemen')].filter(Boolean).join('\n')
  t.pick.setAttribute('aria-label',[title,label,t.progress].filter(Boolean).join(' · '))
  t.pick.querySelector('.tab-label').textContent=title
  t.pick.querySelector('.signal').className='signal '+kind
  t.close.title=tr('Review sluiten (Ctrl+W)')
  if(t.frame)t.frame.title=tr('Review')+' · '+tabName(t)
  t.close.setAttribute('aria-label',tr('Sluit ')+title)
  if(t.active)document.title=tabName(t)+' · Trace'
}
function repaint(){
  for(const t of tabs)paint(t)
  persist()
}
const router=createRouter(request=>native.postMessage(request),paint)
native.addEventListener('message',({data})=>{
  if(data.command==='openFolder')active?.receive?.(data)
  else router.receive(data)
})

function newTab(state={},show=true){
  const t={...state,id:state.id||crypto.randomUUID(),active:false,saving:0,closed:false}
  t.el=node('div','review-tab')
  t.el.draggable=true
  t.pick=button('','',()=>activate(t))
  t.pick.id='tab-'+t.id
  t.pick.setAttribute('role','tab')
  t.pick.append(node('span','signal'),node('span','tab-label'))
  t.pick.ondblclick=()=>rename(t)
  t.close=button('','tab-close',()=>closeTab(t))
  t.close.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 3 10 10M13 3 3 13"/></svg>'
  t.el.append(t.pick,t.close)
  t.el.onauxclick=e=>{if(e.button===1){e.preventDefault();closeTab(t)}}
  t.el.ondragstart=e=>{dragging=t;e.dataTransfer.setData('text/plain',t.id);e.dataTransfer.effectAllowed='move'}
  t.el.ondragover=e=>{if(dragging&&dragging!==t){e.preventDefault();t.el.classList.add('drop')}}
  t.el.ondragleave=()=>t.el.classList.remove('drop')
  t.el.ondrop=e=>{
    e.preventDefault()
    if(!dragging||dragging===t)return
    const to=tabs.indexOf(t)
    tabs.splice(tabs.indexOf(dragging),1)
    tabs.splice(to,0,dragging)
    bar.replaceChildren(...tabs.map(x=>x.el))
    repaint()
  }
  t.el.ondragend=()=>{dragging=null;for(const x of tabs)x.el.classList.remove('drop')}
  tabs.push(t)
  bar.append(t.el)
  if(show)activate(t)
  return t
}
function activate(t,keepFocus=false){
  if(!t||t.closed)return
  if(dialog.open)dialog.close()
  if(active!==t){
    if(active){
      active.handlers?.hide()
      active.frame.inert=true
      active.active=false
    }
    active=t
    t.active=true
    t.result=''
    if(!t.frame){
      const frame=t.frame=document.createElement('iframe')
      frame.title=tr('Review')+' · '+tabName(t)
      frame.id='review-'+t.id
      t.pick.setAttribute('aria-controls',frame.id)
      frame.setAttribute('role','tabpanel')
      frame.setAttribute('aria-labelledby',t.pick.id)
      frame.src='/review.html'
      pages.append(frame)
    }else{
      t.frame.inert=false
      t.handlers?.show()
    }
    repaint()
  }
  t.el.scrollIntoView({block:'nearest',inline:'nearest'})
  if(keepFocus)t.pick.focus({preventScroll:true})
  else t.frame.contentWindow.focus()
}
function closeTab(t){
  if(!t||t.closed)return
  if(t.saving||t.handlers?.busy()){notice(tr('Dit tabblad is bezig. Wacht tot de opdracht klaar is of stop ze eerst.'));return}
  if(t.handlers?.hasDraft()){
    showDialog(tr('Review sluiten?'))
    form.append(node('p','',tr('In deze review staat nog onverstuurde tekst. Als je sluit, gaat dat concept verloren.')))
    actions(tr('Concept wissen en sluiten'),()=>remove(t))
    return
  }
  remove(t)
}
function remove(t){
  if(t.saving||t.handlers?.busy())return notice(tr('Dit tabblad is nog bezig.'))
  const index=tabs.indexOf(t)
  if(index<0)return
  tabs.splice(index,1)
  t.handlers?.hide()
  t.frame?.remove()
  t.el.remove()
  t.handlers=null
  t.receive=null
  if(t.previewLogin)router.send(t,{requestId:0,endpoint:'endPreview',data:{}})
  router.release(t)
  if(active===t){
    active=null
    if(tabs.length)activate(tabs[Math.min(index,tabs.length-1)])
    else newTab()
  }else repaint()
}

function showDialog(title){
  $('#heading').textContent=title
  form.replaceChildren()
  form.onsubmit=e=>e.preventDefault()
  if(!dialog.open)dialog.showModal()
}
function actions(label,submit){
  const row=node('div','actions')
  const go=node('button','primary',label)
  go.type='submit'
  row.append(button(tr('Annuleren'),'outline',()=>dialog.close()),go)
  form.append(row)
  form.onsubmit=e=>{e.preventDefault();dialog.close();submit()}
  row.firstChild.focus()
}
function rename(t){
  showDialog(tr('Review hernoemen'))
  const input=node('input','')
  input.maxLength=60
  input.value=t.alias||''
  input.placeholder=tabName({...t,alias:''})
  input.setAttribute('aria-label',tr('Naam van de review'))
  form.append(input)
  actions(tr('Opslaan'),()=>{t.alias=input.value.trim();repaint()})
  input.focus();input.select()
}
function list(){
  showDialog(tr('Open reviews'))
  const input=node('input',''),rows=node('div','tab-options')
  input.type='search'
  input.placeholder=tr('Zoek op naam, project of gesprek')
  input.setAttribute('aria-label',tr('Open reviews doorzoeken'))
  form.append(input,rows)
  const draw=()=>{
    rows.replaceChildren()
    const term=input.value.trim().toLocaleLowerCase(locale())
    for(const t of tabs){
      const text=[status(t)[1],summary(t)].filter(Boolean).join(' · ')
      if(!(caption(t)+' '+text).toLocaleLowerCase(locale()).includes(term))continue
      const row=node('div',''),pick=button('','switch',()=>activate(t))
      pick.setAttribute('aria-current',t.active)
      pick.append(node('b','',caption(t)),node('small','',text))
      row.append(pick,button(tr('Hernoemen'),'rename',()=>rename(t)))
      rows.append(row)
    }
    if(!rows.childElementCount)rows.append(node('p','',tr('Geen reviews gevonden.')))
  }
  input.oninput=draw
  form.onsubmit=e=>{e.preventDefault();rows.querySelector('.switch')?.click()}
  draw();input.focus()
}
function keyboard(e){
  if(dialog.open)return
  const index=tabs.indexOf(active)
  const action=shortcut(e,index,tabs.length)
  if(action===undefined)return
  e.preventDefault();e.stopImmediatePropagation()
  if(action==='new'){if(!e.repeat)newTab()}
  else if(action==='close'){if(!e.repeat)closeTab(active)}
  else if(action==='list')list()
  else activate(tabs[action])
}
document.addEventListener('keydown',keyboard,true)
bar.addEventListener('keydown',e=>{
  if(e.target.getAttribute('role')!=='tab')return
  const index=tabs.indexOf(active)
  if(e.key==='F2'){e.preventDefault();return rename(active)}
  if(e.key==='Delete'){e.preventDefault();return closeTab(active)}
  const next=({ArrowLeft:index-1,ArrowRight:index+1,Home:0,End:tabs.length-1})[e.key]
  if(next!==undefined){e.preventDefault();activate(tabs[(next+tabs.length)%tabs.length],true)}
})
bar.addEventListener('wheel',e=>{
  if(bar.scrollWidth>bar.clientWidth&&Math.abs(e.deltaY)>Math.abs(e.deltaX)){
    e.preventDefault();bar.scrollLeft+=e.deltaY
  }
},{passive:false})
$('#new').onclick=()=>newTab()
$('#list').onclick=list

// Only these packaged, same-origin review pages may use the native bridge.
window.traceWorkspace={
  connect(child,receive,handlers){
    const t=tabs.find(x=>x.frame?.contentWindow===child)
    if(!t||child.location.href!==location.origin+'/review.html'||t.receive)throw Error(tr('Ongeldig reviewvenster.'))
    t.receive=receive;t.handlers=handlers
    return {
      get active(){return t.active&&!t.closed},
      open(root,base,provider){newTab({root,base,provider})},
      boot:{root:t.root,base:t.base,provider:t.provider,mode:t.mode,group:t.group,path:t.path,section:t.section,initial:t.initial},
      send(request){
        if(t.closed)throw Error(tr('Review gesloten.'))
        if(request.endpoint==='previewLogin')t.previewLogin=true
        if(request.endpoint==='codeFullScreen'){
          if(!t.active)throw Error(tr('Selecteer deze review eerst.'))
          document.body.classList.toggle('expanded',request.data.enabled)
        }
        router.send(t,request)
      },
      describe(info){
        if(t.closed)return
        const update=t.root!==info.root||t.session!==info.session||t.base!==info.base
        Object.assign(t,info)
        t.frame.title=tr('Review')+' · '+tabName(t)
        if(update)repaint()
        else{paint(t);persist()}
      },
      draft(value){
        if(!t.closed&&value!==t.dirty){t.dirty=value;paint(t)}
      },
      theme(mode){
        document.documentElement.dataset.theme=mode
        for(const other of tabs)if(t!==other)other.handlers?.theme(mode)
      },
      keyboard
    }
  }
}

function updateLanguage(){
  document.documentElement.lang=language
  bar.setAttribute('aria-label',tr('Open reviews'))
  $('#new').setAttribute('aria-label',tr('Nieuwe review'))
  $('#new').title=tr('Nieuwe review (Ctrl+T)')
  $('#list').setAttribute('aria-label',tr('Alle open reviews'))
  $('#list').title=tr('Alle open reviews (Ctrl+Shift+A)')
  for(const t of tabs)paint(t)
}
updateLanguage()
window.addEventListener('storage',e=>{
  if(e.key==='trace.language'&&setLanguage(e.newValue))updateLanguage()
})

const savedState=restoreTabs(localStorage.getItem(storeKey))
for(const item of savedState.tabs)newTab(item,false)
// A repository passed to Trace.exe always gets priority over restored tabs.
const startup={id:'',saving:0,receive:({value})=>{
  const root=value?.mainRoot
  if(root){
    const found=tabs.find(t=>t.root?.toLowerCase()===root.toLowerCase())
    if(found)activate(found)
    else newTab({root,base:'HEAD'})
  }else if(tabs.length)activate(tabs.find(t=>t.id===savedState.active)||tabs[0])
  else newTab({initial:true})
}}
router.send(startup,{requestId:1,endpoint:'init',data:{}})
