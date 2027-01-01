import {tr} from './i18n.js'

export function commitPanel({context,api,run,modal,dialog,esc,icon,btn,notice,reload,branches,iconize}){
  let current,request=0,staged,follow
  const get=id=>modal.querySelector('#commit-'+id)
  const button=(key,title,css='outline',disabled=false)=>btn('commit:'+key,title,css,'',disabled)
  const close=()=>btn('close',tr('Annuleren'),'ghost')
  const panel=(title,body)=>dialog(title,'<section class="desk git-panel commit-panel">'+body+'</section>')
  const stamp=doc=>JSON.stringify([doc.root,doc.branch,doc.revision])
  const valid=doc=>current?.key===stamp(doc)
  function syncButton(doc){
    if(doc.pull)return ''
    const s=valid(doc)?current:null
    const status=!s?'…':!s.remote?'':s.ahead||s.behind?'↑ '+s.ahead+' ↓ '+s.behind:s.tracking?'✓':'↑'
    return button('sync',status+' Sync','sync-action',!s?.remote||!s.branch||!!s.operation)
  }
  function queueButton(doc){
    if(doc.pull)return ''
    const count=valid(doc)?current.staged.length:0
    const totals=count?'<span class="commit-totals">+'+current.additions+'  −'+current.deletions+'</span>':''
    return button('open',icon('git-commit-horizontal')+tr('Committen')+(count?' ('+count+')':'')+totals,'primary commit-open',!count||!!current?.operation||!!current?.conflicts?.length)
  }
  async function refresh(fetch=false){
    const {doc}=context()
    if(!doc||doc.pull)return
    const seq=++request,key=stamp(doc)
    try{
      const data=await api(fetch?'gitFetch':'gitView')
      if(seq!==request||!context().doc||stamp(context().doc)!==key)return
      current={...data,key}
      for(const [selector,html] of [['.commit-open',queueButton(doc)],['.sync-action',syncButton(doc)]]){
        const el=document.querySelector(selector)
        if(el)el.outerHTML=html
      }
      iconize()
    }catch{/* Automatic updates must never interrupt a review. */}
  }
  const picked=()=>[...modal.querySelectorAll('.commit-pick:checked')].map(el=>staged.files[Number(el.value)].path)
  const diff=text=>text.split('\n').map(l=>'<span class="'+(l.startsWith('+')?'added':l.startsWith('-')?'removed':'')+'">'+esc(l)+'</span>').join('\n')
  function selection(){
    const paths=picked()
    const files=staged.files.filter(f=>paths.includes(f.path))
    const total=key=>files.reduce((n,f)=>n+f[key],0)
    get('count').textContent=(paths.length===1?'1 '+tr('bestand'):tr('{n} bestanden',{n:paths.length}))+'   +'+total('add')+'  −'+total('del')
    const outside=new Set([...staged.remaining,...staged.files.filter(f=>!paths.includes(f.path)).map(f=>f.path)]).size
    get('outside').textContent=outside===1?tr('1 bestand buiten deze commit'):tr('{n} bestanden buiten deze commit',{n:outside})
    for(const el of modal.querySelectorAll('.commit-confirm'))el.disabled=!paths.length||!get('title').value.trim()
  }
  async function suggest(){
    const {provider,available}=context()
    const title=get('title'),body=get('body'),hint=get('hint'),paths=picked()
    const generation=++staged.generation
    if(!available||!paths.length){hint.textContent=tr('Vul zelf een commitbericht in.');return}
    const initial=[title.value,body.value]
    hint.textContent=tr('Commitbericht maken…')
    try{
      const answer=await api('commitSuggest',{paths,token:staged.token,provider})
      if(!title.isConnected||generation!==staged.generation)return
      if(title.value===initial[0]&&body.value===initial[1]){
        title.value=answer.title
        body.value=answer.body
        staged.generated=[title.value,body.value]
        selection()
      }
      hint.textContent=''
    }catch{
      if(title.isConnected&&generation===staged.generation)hint.textContent=tr('Vul zelf een commitbericht in.')
    }
  }
  async function show(){
    panel(tr('Committen'),'')
    staged={...await run('commitView',{},tr('Voorbeeld')),generation:0}
    const {files,branch,remote,dest}=staged
    const list=files.map((f,i)=>`<div class="commit-file">
      <input type="checkbox" class="commit-pick" aria-label="${esc(f.path)}" value="${i}" ${f.blocked?'disabled':f.external?'':'checked'}>
      <details><summary><code>${esc(f.status)}  ${esc(f.path)}</code>
      ${f.blocked?tr('Afgeschermd'):f.external?'<small>'+tr('Extern of opnieuw te beoordelen')+'</small>':''}
      <span class="spacer"></span><b class="add">+${f.add}</b> <b class="del">−${f.del}</b></summary>
      <pre>${f.blocked?tr('Extern controleren'):diff(f.diff)}</pre></details></div>`).join('')
    panel(tr('Committen'),`<div class="git-meta">${icon('git-branch')}<b>${esc(branch||'HEAD')}</b> ${remote?' → '+esc(remote+'/'+dest.slice(11)):''}<span class="spacer"></span><strong id="commit-count"></strong></div>
      <div class="git-row"><label for="commit-title">${tr('Commitbericht')}</label><span class="spacer"></span><small id="commit-hint" role="status"></small>
      ${button('suggest',icon('refresh-cw')+tr('Opnieuw genereren'),'smallbtn',!context().available)}</div>
      <input id="commit-title" maxlength="200" autocomplete="off">
      <label for="commit-body">${tr('Beschrijving')}</label>
      <textarea id="commit-body" maxlength="3500" rows="3"></textarea>
      <h3>${tr('Klaar voor commit')}</h3>${list||tr('Geen wijzigingen')}
      <p id="commit-outside"></p>
      <div class="git-row commit-actions">${close()}<span class="spacer"></span>${button('save','Commit','outline commit-confirm')}
      ${branch&&remote?button('push','Commit &amp; Push','primary commit-confirm'):''}</div>`)
    get('title').oninput=selection
    for(const el of modal.querySelectorAll('.commit-pick'))el.onchange=()=>{
      staged.generation++
      const auto=staged.generated
      if(auto&&auto[0]===get('title').value&&auto[1]===get('body').value)get('title').value=get('body').value=''
      get('hint').textContent=tr('Selectie gewijzigd. Controleer het bericht.')
      selection()
    }
    selection()
    get('title').focus()
    if(context().available&&picked().length)suggest()
    else if(!context().available)get('hint').textContent=tr('Vul zelf een commitbericht in.')
  }
  async function outcome(reply,committed=false){
    follow=reply
    const prefix=committed?tr('Commit opgeslagen.')+' ':''
    if(reply.need){
      panel(prefix+tr('Synchronisatie nodig'),`<b>${esc(reply.remote+'/'+reply.dest.slice(11))}</b>
        <p>↑ ${reply.ahead} · ↓ ${reply.behind}</p>
        ${reply.need==='rebase'?'<p>'+tr('Rebase herschrijft de lokale geschiedenis.')+'</p>':''}
        ${reply.dirty?'<p class="warning">'+tr('Trace zet lokale wijzigingen en nieuwe bestanden tijdelijk in een stash en herstelt die na afloop. Pauzeer actieve agents eerst.')+'</p>':''}
        <div class="git-row">${close()}${button('continue',(reply.dirty?'Stash + ':'')+(reply.need==='rebase'?'Rebase &amp; Push':'Fast-forward'),'primary')}</div>`)
      return
    }
    if(reply.conflicts?.length){
      await branches('home')
      return
    }
    if(reply.error||reply.stash){
      panel(prefix+tr('Synchronisatie onderbroken'),`<p class="warning">${esc(reply.error)}</p>
        ${reply.stash?'<p>'+tr('Werk bewaard in stash')+' <code>'+esc(reply.stash)+'</code></p>':''}
        ${btn('git:home',tr('Git-acties'),'outline')} ${button('sync',tr('Opnieuw synchroniseren'))}`)
      return
    }
    notice(prefix+(reply.result==='current'?tr('Alles bijgewerkt'):tr('Synchronisatie voltooid')))
  }
  async function action(key){
    if(key==='open')return show()
    if(key==='suggest')return suggest()
    if(key==='sync')return branches('sync')
    if(key==='continue'&&follow?.need){
      const reply=await run('gitSync',{token:follow.token,strategy:follow.need,stash:follow.dirty,confirmed:true},'Sync')
      modal.close()
      await reload()
      return outcome(reply)
    }
    if(!['save','push'].includes(key)||!get('title')?.value.trim())return
    const message=get('title').value.trim()+'\n\n'+get('body').value.trim()
    const reply=await run('commitApply',{token:staged.token,message,paths:picked(),push:key==='push',confirmed:true},tr('Committen'))
    modal.close()
    await reload()
    if(reply.sync)return outcome(reply.sync,true)
    notice(tr('Commit opgeslagen.')+' '+reply.head.slice(0,8))
  }
  return {queueButton,syncButton,refresh,action,outcome}
}
