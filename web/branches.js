import {tr} from './i18n.js'

export function gitPanel({btn,icon,esc,dialog,modal,run,context,open,reload,onSync}){
  let state,pending,conflict,count,result
  const button=(key,title,disabled=false,cls='outline')=>btn('git:'+key,title,cls,'',disabled)
  const value=id=>modal.querySelector('#git-'+id).value
  const page=content=>{
    const {doc}=context()
    dialog(tr('Git-acties'),`<section class="desk git-panel">
      <div class="git-meta">${icon('git-branch')}<b>${esc(doc.branch)}</b> <code>${esc(doc.root)}</code></div>
      ${content}</section>`)
  }
  const back=()=>button('home',tr('Terug'))
  const pre=text=>'<pre>'+esc(text)+'</pre>'
  const labels=()=>({switch:tr('Wisselen'),create:tr('Branch maken'),worktree:tr('Worktree maken'),merge:'Merge',rebase:'Rebase',
    fetch:'Fetch',pull:'Pull',push:'Push',continue:tr('Doorgaan'),abort:tr('Afbreken'),restoreStash:tr('Stash herstellen'),resolve:tr('Opslaan en stagen')})
  const action=(key,disabled=false)=>button('preview:'+key,labels()[key],disabled)
  function home(){
    const {branch,head,dirty,worktrees,branches,conflicts,operation,remote,upstream,track}=state
    const blocked=!!operation||!!conflicts.length
    const list=branches.filter(b=>b.ref!=='refs/heads/'+branch)
    const options=list.map(b=>`<option value="${esc(b.ref)}">${esc(b.name)} · ${b.oid.slice(0,8)}</option>`).join('')
    const active=context().doc.root.replaceAll('\\','/')
    page(`${result?'<div role="status" class="git-result">'+result+'</div>':''}
      <div class="git-row"><code>${head.slice(0,8)} ${esc(upstream||remote||'')} ${esc(track||'')}</code>
        <span class="badge">${dirty?tr('Lokale wijzigingen'):tr('Schone werkmap')}</span><span class="spacer"></span>
        ${button('history',icon('history')+tr('Geschiedenis en grafiek'))}</div>
      ${blocked?`<h3>${esc(operation)} · ${tr('Conflicten')} (${conflicts.length})</h3>
        ${conflicts.map((p,i)=>button('conflict:'+i,esc(p),false,'option')).join('')}
        ${['merge','rebase'].includes(operation)?'<div class="git-row">'+action('continue',!!conflicts.length)+action('abort')+'</div>':''}`:''}
      ${state.recovery?'<div class="git-row">'+tr('Werk bewaard in stash')+' · '+esc(state.recovery.branch)+' <code>'+esc(state.recovery.oid.slice(0,10))+'</code>'+action('restoreStash',blocked||dirty||state.recovery.branch!==branch)+'</div>':''}
      <h3>Worktrees</h3>
      ${worktrees.map((w,i)=>`<div class="git-row git-work"><b>${esc(w.branch||'HEAD')}</b><code>${esc(w.root)}</code><span class="spacer"></span>${w.root===active?icon('check'):button('open:'+i,tr('In nieuw tabblad'))}</div>`).join('')}
      ${blocked?'':`<h3>Branches</h3>
        <div class="git-row"><select id="git-target" aria-label="Branch"><option value="">${tr('Kies een branch')}</option>${options}</select>
        ${action('switch',dirty)}${action('merge',dirty)}${action('rebase',dirty)}</div>
        <div class="git-row"><input id="git-name" aria-label="${tr('Nieuwe branch')}" placeholder="${tr('Nieuwe branch')}">${action('create',dirty)}${action('worktree',!head)}</div>
        <small>${tr('Een worktree opent een nieuwe branch vanaf HEAD in een aparte map naast dit project.')}</small>
        <div class="git-remote">
          <div class="remote-settings"><b>${esc(remote||tr('Geen remote'))}</b>
            ${remote?'<label><input id="git-auto" type="checkbox" role="switch">'+tr('Elke 5 minuten fetchen')+'</label>':''}</div>
          <div class="remote-actions">${action('fetch',!remote)}${action('pull',dirty||!remote)}${action('push',!remote||!branch)}</div>
        </div>`}`)
    result=''
    const auto=modal.querySelector('#git-auto')
    if(auto){
      const key='autoFetch:'+context().doc.root
      auto.checked=localStorage.getItem(key)==='1'
      auto.onchange=()=>localStorage.setItem(key,auto.checked?'1':'0')
    }
    const select=modal.querySelector('#git-target')
    if(select){
      const update=()=>{
        for(const key of ['switch','merge','rebase']){
          const item=list.find(b=>b.ref===select.value)
          modal.querySelector('[data-act="git:preview:'+key+'"]').disabled=dirty||!item||key==='switch'&&(worktrees.some(w=>w.branch===item.name))
        }
      }
      select.onchange=update
      update()
    }
  }
  function editor(text){
    page(`<div class="git-row">${back()}<b>${esc(conflict.path)}</b></div>
      ${text===conflict.text?'':'<details><summary>'+tr('Origineel')+'</summary>'+pre(conflict.text)+'</details>'}
      <textarea id="git-text" aria-label="${tr('Conflicten')}" spellcheck="false"></textarea>
      <div class="git-row">${button('original',tr('Origineel'))}${conflict.draft!==undefined?button('draft',tr('Mijn versie')):''}${button('suggest',tr('AI-voorstel')+' · '+esc(context().provider))}<span class="spacer"></span>${action('resolve')}</div>`)
    modal.querySelector('#git-text').value=text
  }
  return async key=>{
    let [mode,param]=key.split(':')
    if(mode==='sync'){
      page('')
      state=await run('gitView',{},'Sync')
      mode='preview';param='push'
    }
    if(mode==='home'){
      pending=conflict=null
      page('')
      state=await run('gitView',{},tr('Git-acties'))
      return home()
    }
    if(mode==='open'){
      modal.close()
      return open(state.worktrees[Number(param)].root)
    }
    if(mode==='history'||mode==='more'){
      count=mode==='history'?100:count+100
      const rows=await run('gitLog',{count},tr('Geschiedenis en grafiek'))
      const log=rows.map(r=>`<div><em>${esc(r.lane)}</em>${r.id?`<span title="${esc(r.id)}">${r.id.slice(0,8)}</span> <b>${esc(r.refs)}</b> ${esc(r.subject)}  <small>${esc(r.author)} · ${r.date}</small>`:''}</div>`).join('')
      return page(back()+'<h3>'+tr('Geschiedenis en grafiek')+'</h3><div class="git-log">'+(log||tr('Geen commits'))+'</div>'+(count<1500&&rows.length>=count?button('more',tr('Meer laden')):''))
    }
    if(mode==='conflict'){
      const path=state.conflicts[Number(param)]
      conflict={path,...await run('gitConflict',{path},tr('Conflicten'))}
      return editor(conflict.text)
    }
    if(mode==='draft')return editor(conflict.draft)
    if(mode==='original')return editor(conflict.text)
    if(mode==='suggest'){
      conflict.draft=value('text')
      const {path,version}=conflict
      const proposal=await run('gitConflict',{path,version,token:state.token,suggest:true},tr('AI-voorstel'))
      return editor(proposal.text)
    }
    if(mode==='preview'){
      const body={action:param,token:state.token}
      if(!Object.hasOwn(labels(),param))return
      if(param==='restoreStash')body.oid=state.recovery.oid
      if(['create','worktree'].includes(param))body.target=value('name').trim()
      if(['switch','merge','rebase'].includes(param))body.target=value('target')
      if(param==='resolve')Object.assign(body,{path:conflict.path,version:conflict.version,text:value('text')})
      const preview=await run('gitPreview',body,tr('Voorbeeld'))
      pending={...body,proof:preview.proof}
      page(`<h3>${labels()[param]}</h3>${pre('git '+preview.args.map(x=>/\s/.test(x)?JSON.stringify(x):x).join(' '))}
        ${param==='abort'?'<p class="warning">'+tr('Afbreken kan handmatige conflictwijzigingen verwijderen.')+'</p>':''}
        ${param==='rebase'?'<p class="warning">'+tr('Rebase herschrijft de lokale geschiedenis.')+'</p>':''}
        ${param==='push'?'<p class="warning">'+tr('Trace haalt eerst de remote op en synchroniseert daarna. Rebase en stash vragen aparte bevestiging.')+'</p>':''}
        ${preview.detail?pre(preview.detail):''}
        <div class="git-row">${param==='resolve'?button('edit',tr('Terug')):back()}<span class="spacer"></span>${button('apply',tr('Bevestigen')+' · '+labels()[param],false,'primary')}</div>`)
    }
    if(mode==='edit')return editor(pending.text)
    if(mode==='apply'&&pending){
      const sync=pending.action==='push'
      const reply=await run('gitApply',{...pending,confirmed:true},tr('Git-acties'))
      pending=null
      modal.close()
      await reload()
      if(sync)return onSync(reply)
      if(reply.worktree)return open(reply.worktree)
      result=(reply.error?'<div class="warning">'+esc(reply.error)+'</div>':tr('Git-actie voltooid'))+(reply.backup?'<br>'+tr('Herstelpunt')+' · <code>'+esc(reply.backup)+'</code>':'')
      page('')
      state=await run('gitView',{},tr('Git-acties'))
      home()
    }
  }
}
