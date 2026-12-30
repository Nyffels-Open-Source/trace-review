import {tr,locale} from './i18n.js'
// Provider item IDs, not text, identify messages. An overlapping head page
// replaces the mutable latest turns and leaves older pages in place.
export function mergePage(state,page,older=false){
  if(page.unchanged)return {...state,busy:page.busy}
  const incoming=page.messages||[],old=state.messages||[]
  let cursor=page.cursor,rows=incoming
  if(older){
    rows=[...incoming,...old]
  }else if(incoming.length&&page.cursor){
    const first=old.findIndex(m=>m.key===incoming[0].key)
    if(first>=0){
      rows=[...old.slice(0,first),...incoming]
      cursor=state.cursor
    }
  }
  return {messages:[...new Map(rows.map(m=>[m.key,m])).values()],cursor,
    busy:older?state.busy:page.busy,version:older?state.version:page.version}
}

export function conversationLinks(doc,provider,row,session){
  const review=doc.messages.findLast(m=>m.session===session&&m.provider===provider&&
    (row.role==='user'?row.turn&&m.turnId===row.turn:
      m.assistantId&&row.id===m.assistantId&&(!m.turnId||m.turnId===row.turn)))
  if(row.role!=='assistant')return {review,links:[]}
  const changed=new Set(review?.newBlocks),context=new Set(review?.contextIds)
  const reported=new Set(row.paths)
  const links=[]
  for(const file of doc.files){
    if(file.omitted)continue
    let exact=false
    for(const h of file.hunks){
      const after=changed.has(h.id)
      if(!after&&!context.has(h.id))continue
      links.push({id:h.id,path:file.path,line:h.newStart||h.oldStart,kind:after?tr('Na opdracht'):tr('Context')})
      exact=true
    }
    if(!exact&&reported.has(file.path)&&file.hunks[0]){
      links.push({id:file.hunks[0].id,path:file.path,kind:tr('Huidige diff')})
    }
  }
  return {links,review}
}

export function renderConversation(state,doc,provider,session,{name,icon,esc,btn,message}){
  const stamp=new Intl.DateTimeFormat(locale(),{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})
  let html=state.cursor?btn('older',icon('chevron-up')+(state.older?tr('Laden…'):tr('Oudere berichten')),'older','',state.loading):''
  if(!state.messages.length&&!state.error&&!state.delivered){
    html+=state.loading?'<div class="running" role="status">'+icon('loader-circle')+`${tr('Gesprek laden…')}</div>`:
      `<p class="muted">${tr('Nog geen berichten in dit gesprek.')}</p>`
  }
  let missing=false
  for(const row of state.messages){
    const {links,review}=conversationLinks(doc,provider,row,session)
    const user=row.role==='user'
    const when=row.date&&Number.isFinite(row.date)?stamp.format(row.date):''
    if(!user&&!links.length)missing=true
    const text=user&&review?review.question:row.text
    const body=user?'<div class="bubble">'+esc(text)+'</div>':
      '<div class="response"><div>'+message(text)+'</div></div>'
    const jump=links.map(link=>btn('conversationDiff:'+link.id,icon('file-diff')+
      '<span>'+link.kind+' · '+esc(link.path)+(link.line?' · '+link.line:'')+'</span>','conversation-jump')).join('')
    html+='<article data-message="'+esc(row.key)+'" class="transcript-row '+(user?'mine':'theirs')+'">'+
      '<div class="byline"><b>'+(user?tr('Jij'):name(provider))+'</b><time>'+esc(when)+'</time></div>'+body+jump+'</article>'
  }
  const recent=state.delivered
  if(recent&&!state.messages.some(row=>row.id===recent.assistantId)){
    html+='<div class="bubble">'+esc(recent.question)+'</div><div class="response"><b class="row">'+name(provider)+'</b><div>'+message(recent.answer)+'</div></div>'
  }
  if(missing)html+=`<small class="no-attribution">${tr('Voor berichten zonder diffkoppeling is geen betrouwbare wijziging bekend.')}</small>`
  if(state.error)html+='<div class="conversation-error" role="alert">'+esc(state.error)+btn('reloadConversation',tr('Opnieuw laden'),'outline')+'</div>'
  return html
}
