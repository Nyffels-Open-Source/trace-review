import {tr} from './i18n.js'
// Each review starts numbering its own RPC calls at 1. Only the workspace
// talks to WebView2, so both calls and streaming replies need a window-wide ID.
const jobs=new Set(['chat','explain','quality','plan','assessment','second','perform','gitApply','gitSync','commitApply','gitConflict','claudeLogin'])
const saves=new Set([...jobs,'link','approve','toggle','note','resolve'])
export function createRouter(post,changed){
  const pending=new Map()
  let sequence=0
  function send(tab,request){
    const {endpoint,requestId}=request
    const id=++sequence
    const entry={tab,endpoint,requestId}
    pending.set(id,entry)
    if(saves.has(endpoint)){tab.saving++;changed(tab)}
    try{post({...request,requestId:id,data:{...request.data,tabId:tab.id}})}
    catch(e){receive({requestId:id,error:e.message})}
  }
  function receive(message){
    const stream=message.command==='stream'
    const id=stream?message.forRequest:message.requestId
    const entry=pending.get(id)
    if(!entry)return
    const {tab,endpoint,requestId}=entry
    if(stream){
      if(!tab.closed&&endpoint==='chat')tab.receive({...message,forRequest:requestId})
      return
    }
    pending.delete(id)
    if(saves.has(endpoint)){
      tab.saving--
      if(jobs.has(endpoint)&&!tab.active)tab.result=message.error?'error':'done'
      changed(tab)
    }
    if(!tab.closed)tab.receive({...message,requestId})
    else if(endpoint!=='closeTab')release(tab)
  }
  function release(tab){
    tab.closed=true
    if(![...pending.values()].some(p=>p.tab===tab))send(tab,{requestId:0,endpoint:'closeTab',data:{}})
  }
  return {send,receive,release}
}

export const fileName=path=>path?.split(/[\\/]/).filter(Boolean).at(-1)||path
export function tabName(tab){
  if(!tab.alias&&/^https:\/\//i.test(tab.root)){
    const parts=tab.root.split('/')
    try{return '#'+parts.at(-1)+' · '+decodeURIComponent(parts.at(-3))}catch{}
  }
  return tab.alias||fileName(tab.root)||tr('Nieuwe review')
}
export function summary(tab){
  return [tab.root,tab.branch,tab.base===':index'?'Index':tab.base,tab.session,tab.progress].filter(Boolean).join(' · ')
}
export function restoreTabs(raw){
  try{
    const {tabs,active}=JSON.parse(raw)
    const ids=new Set(),list=[]
    for(const t of tabs){
      if(!t||!/^([a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12})$/.test(t.id)||ids.has(t.id))continue
      if(typeof t.root!=='string'||!t.root||typeof t.base!=='string')continue
      ids.add(t.id)
      list.push({id:t.id,root:t.root,base:t.base,alias:typeof t.alias==='string'?t.alias.slice(0,60):'',
        provider:t.provider==='claude'?'claude':'codex',group:typeof t.group==='string'?t.group:undefined,
        path:typeof t.path==='string'?t.path:undefined,section:['code','impact','tests','visuals','diagram'].includes(t.section)?t.section:'code',
        mode:['session','last','all','uncertainSession','uncertainLast'].includes(t.mode)?t.mode:'auto'})
    }
    return {tabs:list,active:ids.has(active)?active:list[0]?.id}
  }catch{return {tabs:[]}}
}
export function saveTabs(tabs,active){
  // Never put conversation titles, messages, credentials, or drafts in Web Storage.
  return JSON.stringify({active:active?.id,tabs:tabs.filter(t=>t.root).map(({id,root,base,alias,provider,mode,group,path,section})=>
    ({id,root,base,alias,provider,mode,group,path,section}))})
}
export function shortcut(e,index,length){
  if(e.isComposing||!e.ctrlKey||e.altKey||e.metaKey)return
  const key=e.key.toLowerCase()
  if(key==='tab')return (index+length+(e.shiftKey?-1:1))%length
  if(e.shiftKey)return key==='a'?'list':undefined
  if(key==='t')return 'new'
  if(key==='w')return 'close'
  if(/^[1-9]$/.test(key))return key==='9'?length-1:Math.min(length-1,Number(key)-1)
}
