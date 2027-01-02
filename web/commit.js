import {tr} from './i18n.js'

export function localMessage(files){
  const clean=s=>s.replace(/[\x00-\x1f\x7f]/g,' ').trim()
  const names=files.map(f=>clean(f.path.split('/').pop()))
  const folders=[...new Set(files.map(f=>f.path.includes('/')?clean(f.path.split('/')[0]):'.'))]
  const target=names.length===1?names[0]:tr('{n} bestanden',{n:names.length})
  const scope=names.length>1&&folders.length<=3&&!folders.includes('.')?' '+tr('in {folders}',{folders:folders.join(', ')}):''
  const title=files.every(f=>f.status==='A')?tr('Voeg {target} toe',{target}):
    files.every(f=>f.status==='D')?tr('Verwijder {target}',{target}):tr('Werk {target} bij',{target})
  const groups=new Map()
  for(const f of files){
    const folder=clean(f.path.slice(0,f.path.lastIndexOf('/')+1))
    if(!groups.has(folder))groups.set(folder,[])
    groups.get(folder).push(clean(f.path.split('/').pop()))
  }
  const body=files.length===1?'':[...groups].map(([folder,items])=>
    '- '+folder+(items.length===1?items[0]:'  ('+items.length+') '+items.slice(0,3).join(', ')+(items.length>3?'…':''))).join('\n')
  return {title:(title+scope).slice(0,200),body:body.slice(0,3500)}
}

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
    return button('open',icon('git-commit-horizontal')+tr('Bekijk commit')+'<span class="commit-stage">'+(count===1?tr('1 bestand gestaged'):tr('{n} bestanden gestaged',{n:count}))+'</span>','outline commit-open',!count||!!current?.operation||!!current?.conflicts?.length)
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
    const paths=new Set(picked())
    const files=staged.files.filter(f=>paths.has(f.path))
    const total=key=>files.reduce((n,f)=>n+f[key],0)
    get('count').textContent=tr('{n} van {total} bestanden geselecteerd',{n:paths.size,total:staged.files.length})+'   +'+total('add')+'  −'+total('del')
    const outside=new Set([...staged.remaining,...staged.files.filter(f=>!paths.has(f.path)).map(f=>f.path)]).size
    get('outside').textContent=!outside?'':outside===1?tr('1 bestand buiten deze commit'):tr('{n} bestanden buiten deze commit',{n:outside})
    for(const group of modal.querySelectorAll('.commit-group')){
      const picks=[...group.querySelectorAll('.commit-pick:not(:disabled)')]
      const count=picks.filter(el=>el.checked).length
      const box=group.querySelector('.commit-all')
      box.disabled=!picks.length
      box.checked=!!count&&count===picks.length
      box.indeterminate=!!count&&!box.checked
      group.querySelector('small').textContent=count+' / '+picks.length
    }
    for(const el of modal.querySelectorAll('.commit-confirm'))el.disabled=!paths.size||!get('title').value.trim()
    modal.querySelector('.commit-retry').disabled=!paths.size||!context().available||staged.pending
    return files
  }
  function draft(delay=0,explicit=false){
    clearTimeout(staged.timer)
    const generation=++staged.generation
    const title=get('title'),body=get('body'),hint=get('hint')
    const active=()=>modal.open&&title.isConnected&&generation===staged.generation
    const {provider,available}=context()
    staged.pending=false
    const files=selection()
    if(!files.length){
      if(!staged.titleEdited)title.value=''
      if(!staged.bodyEdited)body.value=''
      hint.textContent=tr('Kies minstens één bestand.')
      return
    }
    if((staged.titleEdited||staged.bodyEdited)&&!explicit){
      const local=localMessage(files)
      if(!staged.titleEdited)title.value=local.title
      if(!staged.bodyEdited)body.value=local.body
      hint.textContent=tr('Selectie gewijzigd. Controleer het bericht.')
      selection()
      return
    }
    const fill=(message,status)=>{
      staged.titleEdited=false
      staged.bodyEdited=false
      title.value=message.title
      body.value=message.body
      hint.textContent=status
      staged.pending=false
      selection()
    }
    const fallback=reason=>{
      if(title.value.trim()||body.value.trim()){
        staged.pending=false
        hint.textContent=tr('Genereren mislukt. Je bericht is behouden.')
        selection()
      }else fill(localMessage(files),reason)
    }
    if(!available)return fallback(tr('Lokaal voorstel · AI niet beschikbaar'))
    if(files.reduce((n,f)=>n+f.diff.length+1,-1)>90000)return fallback(tr('Lokaal voorstel · selectie te groot voor AI'))
    staged.pending=true
    hint.textContent=tr('Commitbericht maken…')
    selection()
    staged.timer=setTimeout(async()=>{
      if(!active())return
      try{
        const answer=await api('commitSuggest',{paths:files.map(f=>f.path),token:staged.token,provider})
        if(!answer?.title?.trim())throw Error()
        if(active())fill(answer,tr('AI-voorstel'))
      }catch(error){
        if(!active())return
        if(error.code==='STALE_REVIEW'){
          staged.pending=false
          hint.textContent=error.message
          for(const el of modal.querySelectorAll('input,textarea,.commit-confirm,.commit-retry'))el.disabled=true
          staged.stale=true
          return
        }
        fallback(/timeout|timed out|tijdslimiet/i.test(error.message)?tr('Lokaal voorstel · AI reageerde te laat'):tr('Lokaal voorstel · AI-generatie mislukt'))
      }
    },delay)
  }
  function fileRow(f,i){
    const name=f.path.split('/').pop()
    return `<div class="commit-file">
      <input type="checkbox" class="commit-pick" aria-label="${esc(f.path)}" value="${i}" ${f.blocked?'disabled':f.external?'':'checked'}>
      <details><summary title="${esc(f.path)}"><b class="commit-status">${esc(f.status)}</b>
      <span class="commit-name">${esc(name)}<small>${esc(f.path.slice(0,-name.length))}</small></span>
      ${f.blocked?tr('Afgeschermd'):f.external?'<small>'+tr('Extern of opnieuw te beoordelen')+'</small>':''}
      <b class="add">+${f.add}</b> <b class="del">−${f.del}</b></summary>
      <pre data-index="${i}"></pre></details></div>`
  }
  function listFiles(files){
    const groups=new Map()
    files.forEach((f,i)=>{
      const folder=f.path.includes('/')?f.path.split('/')[0]:''
      if(!groups.has(folder))groups.set(folder,[])
      groups.get(folder).push(fileRow(f,i))
    })
    return [...groups].map(([folder,rows])=>!folder||rows.length===1?rows.join(''):
      `<details class="commit-group"><summary><input class="commit-all" type="checkbox" aria-label="${esc(folder)}">
      ${icon('folder')}<strong>${esc(folder)}</strong><small></small></summary>${rows.join('')}</details>`).join('')
  }
  async function show(){
    panel(tr('Committen'),'<div class="commit-loading" aria-busy="true"></div>')
    const loading=modal.querySelector('.commit-loading')
    let view
    try{view=await run('commitView',{},tr('Wijzigingen laden'))}
    catch(error){loading.removeAttribute('aria-busy');throw error}
    if(!loading.isConnected||!modal.open)return
    staged={...view,generation:0}
    const {files,branch,remote,dest}=staged
    panel(tr('Committen'),`<div class="commit-scroll">
      <div class="git-meta">${icon('git-branch')}<b>${esc(branch||'HEAD')}</b> ${remote?' → '+esc(remote+'/'+dest.slice(11)):''}<span class="spacer"></span><strong id="commit-count"></strong></div>
      <div class="git-row"><label for="commit-title">${tr('Commitbericht')}</label><span class="spacer"></span>
      ${button('suggest',icon('refresh-cw')+tr('Opnieuw genereren'),'smallbtn commit-retry',!context().available)}</div>
      <input id="commit-title" maxlength="200" autocomplete="off">
      <small id="commit-hint" role="status"></small>
      <label for="commit-body">${tr('Beschrijving (optioneel)')}</label>
      <textarea id="commit-body" maxlength="3500" rows="3"></textarea>
      <h3>${tr('Klaar voor commit')}</h3>${listFiles(files)||tr('Geen wijzigingen')}
      <p id="commit-outside"></p></div>
      <div class="git-row commit-actions">${close()}<span class="spacer"></span>${branch&&remote?button('push','Commit &amp; Push','outline commit-confirm'):''}
      ${button('save',tr('Lokaal committen'),'primary commit-confirm')}</div>`)
    get('title').oninput=get('body').oninput=event=>{
      if(event.target===get('title'))staged.titleEdited=true
      if(event.target===get('body'))staged.bodyEdited=true
      staged.pending=false
      staged.generation++
      clearTimeout(staged.timer)
      get('hint').textContent=''
      selection()
    }
    for(const el of modal.querySelectorAll('.commit-pick,.commit-all'))el.onchange=()=>{
      if(el.matches('.commit-all')){
        for(const box of el.closest('.commit-group').querySelectorAll('.commit-pick:not(:disabled)'))box.checked=el.checked
      }
      if(!staged.titleEdited)get('title').value=''
      if(!staged.bodyEdited)get('body').value=''
      draft(450)
    }
    for(const pre of modal.querySelectorAll('.commit-file pre'))pre.parentElement.ontoggle=()=>{
      if(!pre.parentElement.open||pre.hasChildNodes())return
      const f=files[pre.dataset.index]
      pre.innerHTML=f.blocked?tr('Extern controleren'):diff(f.diff)
    }
    get('title').focus()
    draft()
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
    if(key==='suggest'&&!staged.stale)return draft(0,true)
    if(key==='sync')return branches('sync')
    if(key==='continue'&&follow?.need){
      const reply=await run('gitSync',{token:follow.token,strategy:follow.need,stash:follow.dirty,confirmed:true},'Sync')
      modal.close()
      await reload()
      return outcome(reply)
    }
    if(!['save','push'].includes(key)||staged.stale||!get('title')?.value.trim())return
    const message=get('title').value.trim()+'\n\n'+get('body').value.trim()
    const reply=await run('commitApply',{token:staged.token,message,paths:picked(),push:key==='push',confirmed:true},tr('Committen'))
    modal.close()
    await reload()
    if(reply.sync)return outcome(reply.sync,true)
    notice(tr('Commit opgeslagen.')+' '+reply.head.slice(0,8))
  }
  return {queueButton,syncButton,refresh,action,outcome}
}
