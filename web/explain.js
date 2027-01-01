import {tr,language} from './i18n.js'
import {draftId} from './review.js'

export function explanationTarget(doc,current,token){
  if(!current||current.blocked)return
  const hunk=token==='all'?undefined:token
  if(!hunk&&token!=='all')return
  const group=hunk?doc.groups.find(g=>g.ids.includes(hunk)):current
  if(!group||group.blocked)return
  if(hunk&&!current.paths.some(path=>doc.files.find(f=>f.path===path)?.hunks.some(h=>h.id===hunk)))return
  return {group,hunk,done:hunk?doc.approved.includes(hunk):group.done}
}

export function explanationKey(doc,provider,{group,hunk}){
  return language+'|'+doc.revision+'|'+draftId(doc,provider,group,hunk?{id:hunk}:null)
}

export function createExplanations({btn,icon,esc,message,name,getContext}){
  const notes=new Map()
  function key(target){
    const {doc,provider}=getContext()
    return explanationKey(doc,provider,target)
  }
  function save(target,note,id=key(target)){
    notes.set(id,note)
    if(notes.size>80)notes.delete(notes.keys().next().value)
  }
  function button(token='all'){
    const block=token!=='all',agent=name(getContext().provider)
    const title=block?tr('Leg dit blok uit'):tr('Leg wijziging uit')
    return btn('explain:'+token,icon('book-open-text')+title,'smallbtn explain-button',title+' · '+agent+tr(' · Alleen lezen'))
  }
  function inline(token){
    const labels=new Map()
    if(notes.size){
      const {doc,current}=getContext()
      const target=explanationTarget(doc,current,token)
      const note=target&&notes.get(key(target))
      if(note&&!note.hidden)for(const {from,to,side,explanation} of note.answer?.sections||[]){
        const range=from===to?tr('Regel {n}',{n:from}):tr('Regels {from}–{to}',{from,to})
        const version=side==='old'?tr('Voorheen'):tr('Nu')
        const id=side+from
        labels.set(id,(labels.get(id)||'')+'<aside class="line-note"><b>'+version+' · '+esc(range)+'</b> '+'<div class="line-description">'+message(explanation)+'</div>'+btn('askLine:'+side+':'+from+':'+to,icon('message-circle')+tr('Doorvragen'),'smallbtn')+'</aside>')
      }
    }
    return (left,right)=>(labels.get('old'+left)||'')+(labels.get('new'+right)||'')
  }
  function body(token){
    if(!notes.size)return ''
    const {doc,provider,current}=getContext()
    const target=explanationTarget(doc,current,token)
    if(!target)return ''
    const note=notes.get(key(target))
    if(!note||note.hidden)return ''
    const agent=note.answer?.local?tr('Lokale vergelijking'):name(provider)
    if(note.loading)return `<div class="explain-wait"><span class="running" role="status">${icon('loader-circle')}${agent}${tr(' maakt een uitleg…')}</span>${btn('stopTask:'+note.taskId,tr('Stop'),'smallbtn')}</div>`
    const hide=btn('hideExplanation:'+token,icon('x'),'icon',tr('Uitleg sluiten'))
    if(note.error)return `<div class="explain-failure" role="alert"><span>${esc(note.error)}</span>${note.login?btn('claudeLogin',icon('log-in')+tr('Opnieuw inloggen'),'smallbtn'):btn('explain:'+token,tr('Opnieuw proberen'),'smallbtn')}${btn('sessions',tr('Sessie kiezen'),'smallbtn')}${hide}</div>`
    const x=note.answer
    const approve=target.done?'<span class="success">'+icon('circle-check')+`${tr('Goedgekeurd')}</span>`:
      btn('acceptExplanation:'+token,icon('check')+(target.hunk?tr('Blok goedkeuren'):tr('Onderdeel goedkeuren')),'smallbtn accept-explanation',target.hunk?tr('Goedkeuren · alleen dit blok'):tr('Goedkeuren · dit onderdeel'))
    return `<section class="explanation" aria-label="${tr('Uitleg van')} ${agent}">
      <div class="row why-header">${icon('book-open-text')}${agent} · ${target.hunk?tr('Dit blok'):tr('Hele onderdeel')}<span class="spacer"></span>${hide}</div>
      <h4>${tr('Wat verandert er?')}</h4>
      <div class="why-field"><b>${tr('Voorheen')}</b> ${message(x.before)}</div>
      <div class="why-field"><b>${tr('Nu')}</b> ${message(x.after)}</div>
      <h4>${tr('Wat is de impact?')}</h4>
      <div class="why-field"><b>${tr('Uit de code')}</b> ${message(x.evidence)}</div>
      <div class="why-field possible"><b>${tr('Mogelijk')}</b> ${message(x.possible)}</div>
      <h4>${tr('Waar moet je op letten?')}</h4>
      ${message(x.check)}
      ${target.hunk&&x.incomplete?'<p class="possible"><b>'+tr('Het blok is afgekort. De uitleg kan onvolledig zijn.')+'</b></p>':''}
      <div class="why-actions">${btn('askExplanation:'+token,icon('message-circle')+tr('Doorvragen'),'smallbtn')}${btn('editExplanation:'+token,icon('pencil-line')+tr('Aanpassing vragen'),'smallbtn')}<span class="spacer"></span>${approve}</div>
    </section>`
  }
  const slot=(token='all')=>`<div class="why-slot" data-why="${esc(token)}" aria-live="polite">${body(token)}</div>`
  function clearLoginErrors(){
    for(const [k,n] of notes)if(n.login)notes.delete(k)
  }
  return {button,slot,inline,body,save,key,clearLoginErrors,get:target=>notes.get(key(target)),remove:(target,id=key(target))=>notes.delete(id)}
}


// Limit automatic explanations to complete, simple interface files in the same folder.
function declarations(h,sign){
  const result=[]
  let current
  for(const [i,line] of h.lines.entries()){
    if(line.startsWith('\\'))continue
    if(!line.startsWith(sign))return []
    const text=line.slice(1).trim()
    if(!text)continue
    if(!current){
      if(sign==='+'&&/^import\s/.test(text))continue
      const match=/^export\s+interface\s+(\w+)\s*\{$/.exec(text)
      if(!match)return []
      current={name:match[1],from:h.oldStart+i,fields:new Map()}
    }else if(/^};?$/.test(text)){
      result.push({...current,to:h.oldStart+i})
      current=null
    }else{
      const field=/^(\w+\??)\s*:\s*([^;{}]+);?$/.exec(text)
      if(!field||current.fields.has(field[1]))return []
      current.fields.set(field[1],field[2].trim())
    }
  }
  return current?[]:result
}

const indexes=new WeakMap()
export function splitFor(doc,{group,hunk}){
  const id=hunk||(group.ids.length===1&&group.ids[0])
  if(!id)return
  let index=indexes.get(doc.files)
  if(!index){
    index=new Map()
    const targets=new Map(),sources=[]
    for(const f of doc.files){
      if(!f.path.endsWith('.ts')||f.hunks.length!==1||f.hunks[0].hidden)continue
      const dir=f.path.slice(0,f.path.lastIndexOf('/')+1)
      const h=f.hunks[0]
      if(f.status==='D')sources.push({dir,h})
      if(!['A','?'].includes(f.status))continue
      const items=declarations(h,'+')
      if(items.length!==1)continue
      const key=dir+items[0].name
      targets.set(key,targets.has(key)?null:{...items[0],file:f.path.slice(dir.length)})
    }
    for(const {dir,h} of sources){
      const items=declarations(h,'-')
      if(items.length<2||new Set(items.map(x=>x.name)).size!==items.length)continue
      const moves=items.map(x=>({...x,target:targets.get(dir+x.name)}))
      if(moves.every(x=>x.target))index.set(h.id,moves)
    }
    indexes.set(doc.files,index)
  }
  return index.get(id)
}

export function splitAnswer(moves){
  const changes=[]
  const sections=moves.map(({from,to,name,fields,target})=>{
    const edits=[]
    for(const key of new Set([...fields.keys(),...target.fields.keys()])){
      const a=fields.get(key),b=target.fields.get(key)
      if(a!==b)edits.push(`\`${key}: ${a??'∅'} → ${b??'∅'}\``)
    }
    if(edits.length)changes.push(name+' · '+edits.join(', '))
    return {from,to,side:'old',explanation:name+' → `'+target.file+'` · '+(edits.join(', ')||tr('Velden ongewijzigd'))}
  })
  return {local:true,sections,before:tr('{n} interfaces stonden samen in één bestand.',{n:moves.length}),
    after:tr('Elke interface staat nu in een eigen bestand in dezelfde map.'),
    evidence:changes.join(' · ')||tr('Velden ongewijzigd'),
    possible:tr('Imports via het oude bestand kunnen nog aanpassing vereisen.'),
    check:tr('Controleer de importpaden en de types op de plaatsen waar de interfaces worden gebruikt.')}
}
