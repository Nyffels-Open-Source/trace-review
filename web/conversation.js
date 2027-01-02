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
      links.push({file:doc.files.indexOf(file),path:file.path,kind:tr('Bestand genoemd')})
    }
  }
  return {links,review}
}

export {chatMarkup} from './markdown.js'

export function renderConversation(state,doc,provider,session,{name,icon,esc,btn,message}){
  const stamp=new Intl.DateTimeFormat(locale(),{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})
  let html=state.cursor?btn('older',icon('chevron-up')+(state.older?tr('Laden…'):tr('Oudere berichten')),'older','',state.loading):''
  const local=doc.messages.filter(m=>m.local&&m.session===session&&m.provider===provider)
  const appendLocal=until=>{
    while(local.length&&local[0].time<=until){
      const m=local.shift()
      html+='<div class="bubble">'+esc([m.question,...(m.extra||[])].join('\n'))+'</div><div class="response"><b class="row">'+name(provider)+' · '+tr('Alleen in Trace')+'</b><div>'+message(m.answer)+'</div></div>'
    }
  }
  if(!state.messages.length&&!local.length&&!state.error&&!state.delivered){
    html+=state.loading?'<div class="running" role="status">'+icon('loader-circle')+`${tr('Gesprek laden…')}</div>`:
      `<p class="muted">${tr('Nog geen berichten in dit gesprek.')}</p>`
  }
  const last=new Map()
  for(const row of state.messages)if(row.turn&&row.role==='assistant')last.set(row.turn,row)
  const userTurns=new Map()
  let progress=''
  for(const row of state.messages){
    const {links,review}=conversationLinks(doc,provider,row,session)
    const user=row.role==='user'
    if(user&&row.date)appendLocal(row.date)
    const when=row.date&&Number.isFinite(row.date)?stamp.format(row.date):''
    const index=userTurns.get(row.turn)||0
    const text=user&&review?[review.question,...(review.extra||[])][index]??row.text:row.text
    if(user)userTurns.set(row.turn,index+1)
    if(!user&&row.turn&&last.get(row.turn)!==row&&!links.length&&!row.text.includes('::browser-complete')){
      progress+=message(row.text)
      continue
    }
    if(progress){
      html+='<details class="chat-progress"><summary>'+tr('Tussenstappen')+'</summary>'+progress+'</details>'
      progress=''
    }
    const body=user?'<div class="bubble">'+esc(text)+'</div>':
      '<div class="response"><div>'+message(text)+'</div></div>'
    const sources=links.map(link=>{
      const action=link.id?'conversationDiff:'+link.id:'conversationFile:'+link.file
      const label=link.kind+' · '+link.path+(link.line?' · '+link.line:'')
      const leaf=link.path.split('/').pop()
      const short=links.some(other=>other.path!==link.path&&other.path.endsWith('/'+leaf))?link.path:leaf
      return btn(action,icon(link.id?'file-diff':'file')+'<span>'+esc(short)+(link.line?' · '+link.line:'')+'<small>'+link.kind+'</small></span>','conversation-jump',label)
    }).join('')
    const jump=links.length>1?'<details class="chat-sources"><summary>'+tr('Verwijzingen ({n})',{n:links.length})+'</summary>'+sources+'</details>':sources
    html+='<article data-message="'+esc(row.key)+'" class="transcript-row '+(user?'mine':'theirs')+'">'+
      '<div class="byline"><b>'+(user?tr('Jij'):name(provider))+'</b><time>'+esc(when)+'</time></div>'+body+jump+'</article>'
  }
  appendLocal(Infinity)
  const recent=state.delivered
  if(recent&&!state.messages.some(row=>row.id===recent.assistantId)){
    html+='<div class="bubble">'+esc(recent.question)+'</div><div class="response"><b class="row">'+name(provider)+'</b><div>'+message(recent.answer)+'</div></div>'
  }

  if(state.error)html+='<div class="conversation-error" role="alert">'+esc(state.error)+btn('reloadConversation',tr('Opnieuw laden'),'outline')+'</div>'
  return html
}
