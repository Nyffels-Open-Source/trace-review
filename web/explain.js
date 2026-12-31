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
  function walkthrough(answer){
    const steps=answer.sections||[]
    if(!steps.length&&!answer.incomplete)return ''
    const warning=answer.incomplete?'<p class="possible"><b>'+tr('Het blok is afgekort. De uitleg kan onvolledig zijn.')+'</b></p>':''
    if(!steps.length)return warning
    const rows=steps.map(({from,to,side,explanation})=>{
      const range=from===to?tr('Regel {n}',{n:from}):tr('Regels {from}–{to}',{from,to})
      const version=side==='old'?tr('Voorheen'):tr('Nu')
      return '<p><b>'+version+' · '+range+'</b> '+message(explanation)+'</p>'
    })
    return '<h4>'+tr('Stap voor stap')+'</h4>'+warning+rows.join('')
  }
  function body(token){
    if(!notes.size)return ''
    const {doc,provider,current}=getContext()
    const target=explanationTarget(doc,current,token)
    if(!target)return ''
    const note=notes.get(key(target))
    if(!note||note.hidden)return ''
    const agent=name(provider)
    if(note.loading)return `<div class="explain-wait"><span class="running" role="status">${icon('loader-circle')}${agent}${tr(' maakt een uitleg…')}</span>${btn('stopTask:'+note.taskId,tr('Stop'),'smallbtn')}</div>`
    const hide=btn('hideExplanation:'+token,icon('x'),'icon',tr('Uitleg sluiten'))
    if(note.error)return `<div class="explain-failure" role="alert"><span>${esc(note.error)}</span>${note.login?btn('claudeLogin',icon('log-in')+tr('Opnieuw inloggen'),'smallbtn'):btn('explain:'+token,tr('Opnieuw proberen'),'smallbtn')}${btn('sessions',tr('Sessie kiezen'),'smallbtn')}${hide}</div>`
    const x=note.answer
    const approve=target.done?'<span class="success">'+icon('circle-check')+`${tr('Goedgekeurd')}</span>`:
      btn('acceptExplanation:'+token,icon('check')+tr('Goedkeuren'),'smallbtn accept-explanation',target.hunk?tr('Goedkeuren · alleen dit blok'):tr('Goedkeuren · dit onderdeel'))
    return `<section class="explanation" aria-label="${tr('Uitleg van')} ${agent}">
      <div class="row why-header">${icon('book-open-text')}${agent} · ${target.hunk?tr('Dit blok'):tr('Hele onderdeel')}<span class="spacer"></span>${hide}</div>
      <h4>${tr('Wat verandert er?')}</h4>
      <p><b>${tr('Voorheen')}</b> ${message(x.before)}</p>
      <p><b>${tr('Nu')}</b> ${message(x.after)}</p>
      <h4>${tr('Wat is de impact?')}</h4>
      <p><b>${tr('Uit de code')}</b> ${message(x.evidence)}</p>
      <p class="possible"><b>${tr('Mogelijk')}</b> ${message(x.possible)}</p>
      <h4>${tr('Waar moet je op letten?')}</h4>
      <p>${message(x.check)}</p>
      ${target.hunk?walkthrough(x):''}
      <div class="why-actions">${btn('askExplanation:'+token,icon('message-circle')+tr('Doorvragen'),'smallbtn')}${btn('editExplanation:'+token,icon('pencil-line')+tr('Aanpassing vragen'),'smallbtn')}<span class="spacer"></span>${approve}</div>
    </section>`
  }
  const slot=(token='all')=>`<div class="why-slot" data-why="${esc(token)}" aria-live="polite">${body(token)}</div>`
  function clearLoginErrors(){
    for(const [k,n] of notes)if(n.login)notes.delete(k)
  }
  return {button,slot,body,save,key,clearLoginErrors,get:target=>notes.get(key(target)),remove:(target,id=key(target))=>notes.delete(id)}
}
