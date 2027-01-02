import {tr,locale,groupTitle,timelineLabel} from './i18n.js'
const time=ms=>new Intl.DateTimeFormat(locale(),{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(ms)
const labels={met:'Gevonden',partial:'Gedeeltelijk',missing:'Ontbreekt',unclear:'Onzeker',extra:'Buiten opdracht',high:'Hoog',medium:'Middel',low:'Laag',
  pass:'Geslaagd',fail:'Mislukt',unavailable:'Niet uitvoerbaar',timeout:'Tijd verstreken',stopped:'Gestopt',
  new:'Nieuwe fout',fixed:'Controle hersteld',both:'Beide versies falen',stable:'Beide versies slagen',unknown:'Geen sluitende vergelijking'}
const pages=[['home','layout-dashboard','Overzicht'],['assessment','list-checks','Opdracht'],['second','scan-search','Tweede review'],['notes','messages-square','Opmerkingen'],['timeline','history','Tijdlijn'],['quality','flask-conical','Controles'],['git','undo-2','Herstelpunten']]
const lineName=h=>h.path+' · '+(h.newStart||h.oldStart||1)
const valid=(record,doc)=>record?.revision===doc.revision&&!record.drift&&(record!==doc.assessment||record.goal===doc.goal)
const $=q=>document.querySelector(q)

export function reviewSummary(doc){
  const done=doc.groups.filter(g=>g.done).length
  const usable=doc.groups.filter(g=>!g.blocked)
  const open=usable.filter(g=>!g.done)
  const risks=[]
  const push=(text,action,level='warn')=>risks.push({text,action,level})
  for(const g of usable){
    if(g.recheck?.length)push(groupTitle(g)+tr(' opnieuw bekijken · ')+g.recheck.join(', '),'go:'+g.ids[0],'bad')
    else if(g.changed&&!g.checked)push(groupTitle(g)+tr(' is opnieuw gewijzigd'),'go:'+g.ids[0])
    else if(!g.done&&g.flag)push(tr(g.flag)+' · '+groupTitle(g),'go:'+g.ids[0])
  }
  const openNotes=doc.notes.filter(n=>!n.closed)
  if(openNotes.length)push(openNotes.length===1?tr('1 openstaande opmerking'):openNotes.length+tr(' openstaande opmerkingen'),'notes','bad')
  const legacy=usable.filter(g=>g.legacy)
  if(legacy.length)push(tr('Oudere goedkeuringen zonder controle van afhankelijkheden · ')+legacy.length,'go:'+legacy[0].ids[0])
  const blocked=doc.groups.filter(g=>g.blocked)
  if(blocked.length)push(tr('Extern controleren · ')+blocked.length+tr(' afgeschermd'),'external')
  for(const k of ['assessment','second']){
    const report=doc[k]
    if(!report)continue
    if(!valid(report,doc))push((k==='second'?tr('Tweede review'):tr('Opdrachtcontrole'))+tr(' is verouderd'),k)
    else for(const i of report.items)if(i.status!=='met')push(tr(labels[i.status])+' · '+i.title,k,['high','missing'].includes(i.status)?'bad':'warn')
  }
  const checks=doc.checks.filter(r=>valid(r,doc))
  if(!checks.length&&!doc.pull)push(tr('Nog geen controles uitgevoerd op deze versie'),'quality','info')
  const seen=new Set()
  for(const c of checks){
    if(seen.has(c.label))continue
    seen.add(c.label)
    if(c.after.state!=='pass')push(c.label+' · '+tr(labels[c.after.state]),'quality','bad')
  }
  const severity={bad:0,warn:1,info:2}
  risks.sort((a,b)=>severity[a.level]-severity[b.level])
  return {done,open:open.length,risks,openNotes,order:doc.order.filter(i=>!doc.groups[i].done&&!doc.groups[i].blocked)}
}

export function createDesk({get,api,btn,icon,esc,message=esc,dialog,close,run,go,ask,notify,sessionQuestions,begin,skipped=()=>[],resume}){
  let tasks=[],op,questions=[],target=''
  const button=(action,label,cls='outline',disabled=false)=>btn('desk:'+action,label,cls,'',disabled)
  const chip=(text,cls='')=>`<span class="desk-chip ${cls}">${esc(text)}</span>`
  const row=(action,text,sub='',tag='')=>button(action,`<span><b>${esc(text)}</b>${sub?'<small>'+esc(sub)+'</small>':''}</span>${tag}${icon('chevron-right')}`,'desk-row')
  const empty=text=>'<div class="desk-empty">'+esc(text)+'</div>'
  const field=(id,text,options)=>`<label for="${id}">${text}</label><select id="${id}">${options}</select>`
  const option=(value,text,selected=false)=>`<option value="${esc(value)}" ${selected?'selected':''}>${esc(text)}</option>`
  function page(key,body){
    const {doc}=get()
    dialog(tr('Reviewoverzicht'),`<section class="desk"><div class="desk-nav">${pages.filter(([id])=>!doc.pull||!['quality','git'].includes(id)).map(([id,n,title])=>button(id,icon(n)+tr(title)+(id==='notes'&&doc.notes.some(x=>!x.closed)?'<small>'+doc.notes.filter(x=>!x.closed).length+'</small>':''),key===id?'active':'')).join('')}</div>
      <div class="desk-view" tabindex="-1">${body}</div></section>`)
    $('.desk-view')?.focus({preventScroll:true})
  }
  function home(doc){
    const s=reviewSummary(doc),added=doc.files.reduce((a,f)=>a+f.additions,0),removed=doc.files.reduce((a,f)=>a+f.deletions,0)
    const subset=doc.scope?.uncertain?tr('Niet met zekerheid toegewezen'):doc.scope?.mode==='last'?tr('Laatste opdracht'):doc.scope?.mode==='session'?tr('Deze sessie'):tr('Alle wijzigingen')
    return `<div class="desk-intro"><div><small>${esc(doc.name)} · ${esc(doc.branch)} · ${subset}</small><h2>${s.open?s.open+tr(' nog te beoordelen'):doc.groups.length?tr('Geen open codeblokken'):tr('Geen wijzigingen in de selectie')}</h2></div>
      <div class="row">${skipped().length?button('resume',icon('rotate-ccw')+tr('Overgeslagen hervatten ({n})',{n:skipped().length}),'primary'):''}${button('begin',icon('play')+tr('Start review'),skipped().length?'outline':'primary',!s.open)}</div></div>
      <h3>${tr('Aandacht nodig')}</h3>${s.risks.map(r=>button(r.action,'<i class="risk-dot '+r.level+'"></i><span>'+esc(r.text)+'</span>'+icon('chevron-right'),'desk-row risk')).join('')||empty(tr('Geen open aandachtspunten gevonden.'))}
      <div class="desk-metrics">${[[doc.files.length,tr('Bestanden')],[doc.groups.length,tr('Onderdelen')],[s.done,tr('Goedgekeurd')],['+'+added+'  −'+removed,tr('Regels')]].map(([value,label])=>`<div><b>${value}</b><small>${label}</small></div>`).join('')}</div>
      <h3>${tr('Aanbevolen volgorde')}</h3><small>${tr('Van datamodel en logica naar API, schermen en tests.')}</small>
      ${s.order.map((i,n)=>{const g=doc.groups[i];return row('go:'+g.ids[0],(n+1)+'. '+groupTitle(g),g.paths.join(' · '),chip(g.layer?.split(' · ').map(x=>tr(x)).join(' · ')||'Code'))}).join('')||empty(tr('Geen open onderdelen.'))}`
  }
  function links(doc,ids){
    return ids.map(id=>{
      const file=doc.files.find(f=>f.hunks.some(h=>h.id===id))
      if(!file)return ''
      const h=file.hunks.find(h=>h.id===id)
      return button('go:'+id,icon('file-diff')+esc(file.path)+' · '+(h.newStart||h.oldStart||1),'smallbtn')
    }).join('')
  }
  function audit(doc,key){
    const {provider,available}=get()
    const result=doc[key],second=key==='second'
    questions=[...new Set([...sessionQuestions(),...doc.messages.slice().reverse().map(m=>m.question)])].filter(Boolean).slice(0,40)
    const agent=available[provider]?provider:provider==='codex'?'claude':'codex'
    const info=second?tr('Een nieuwe sessie beoordeelt de diff op fouten, regressies, randgevallen en ontbrekende tests. De reviewer ontvangt geen chatgeschiedenis.'):tr('Controleer of de wijzigingen de oorspronkelijke vraag beantwoorden en wat er buiten de opdracht valt.')
    return `<h2>${second?tr('Onafhankelijke review'):tr('Opdracht versus resultaat')}</h2><p>${info}</p>
      ${!second&&questions.length?field('source-goal',tr('Uit een eerder bericht'),option('',tr('Kies een vraag…'))+questions.map((q,i)=>option(i,q.slice(0,95))).join('')):''}
      <label for="intent">${tr('Opdracht ')}${second?tr('(optioneel)'):''}</label><textarea rows="3" maxlength="6000" id="intent" placeholder="${tr('Welk gedrag verwacht je?')}">${esc(doc.goal||'')}</textarea>
      <div class="desk-tools"><select aria-label="${tr('Reviewer')}" id="review-provider">${['codex','claude'].filter(p=>available[p]).map(p=>option(p,p==='codex'?'Codex':'Claude Code',p===agent)).join('')}</select>
      ${button('audit:'+key,icon('scan-search')+(second?tr('Review starten'):tr('Opdracht controleren')),'primary',!Object.values(available).some(Boolean))}</div>
      <small>${tr('Alleen lezen · de gekozen agent ontvangt de opdracht, leesbare diffblokken uit de selectie en controlestatussen. Dit kan gebruikskosten meebrengen.')}</small>
      ${result?`<h3>${tr('Resultaat · ')}${esc(result.provider)} · ${time(result.time)}</h3>
      ${valid(result,doc)?'':chip(tr('Verouderd · code of opdracht gewijzigd'),'warn')}
      ${result.goal?`<small>${tr('Beoordeeld voor ')}`+esc(result.goal)+'</small>':''}
      ${result.clipped||result.skipped?'<p>'+result.clipped+tr(' blokken ingekort · ')+result.skipped+`${tr(' overgeslagen')}</p>`:''}
      ${result.items.map((item,i)=>`<article class="desk-card">${chip(tr(labels[item.status]),['high','missing'].includes(item.status)?'bad':item.status==='met'?'ok':'warn')}<b>${esc(item.title)}</b>
        ${message(item.detail)}<div class="desk-tools">${links(doc,item.ids)}${item.ids.length&&valid(result,doc)&&item.status!=='met'?button('finding:'+key+':'+i,tr('Opvolgen'),'smallbtn'):''}</div></article>`).join('')||empty(tr('Geen onderbouwde bevindingen ontvangen.'))}
      <small>${tr('AI-beoordeling · controleer de verwijzingen. Een positieve beoordeling keurt geen code goed.')}</small>`:''}`
  }
  function noteEditor(doc,hunk,initial=''){
    const f=doc.files.find(file=>file.hunks.some(h=>h.id===hunk))
    if(!f)return empty(tr('Dit blok is niet meer beschikbaar.'))
    const h=f.hunks.find(h=>h.id===hunk)
    const list=h.lines.map((s,i)=>s.startsWith('\\')?'':option(i,s.slice(0,160))).join('')
    target=hunk
    return `<h2>${tr('Opmerking plaatsen')}</h2><p>${esc(f.path)}${tr(' · regel ')}${h.newStart||h.oldStart||1}</p>
      ${field('at-line',tr('Regel'),option(-1,tr('Hele blok'))+list)}
      ${field('note-type',tr('Soort'),option('question',tr('Vraag stellen'))+option('request',tr('Aanpassing vragen'),!!initial))}
      <label for="note-text">${tr('Opmerking')}</label><textarea id="note-text" rows="4" maxlength="4000">${esc(initial)}</textarea>
      <div class="desk-tools">${button('saveNote',tr('Opmerking bewaren'),'primary')}${button('notes',tr('Annuleren'))}</div>
      <small>${tr('De opmerking blijft lokaal totdat je ze zelf naar de chat brengt.')}</small>`
  }
  function notes(doc){
    const display=n=>{
      const live=doc.files.find(f=>f.path===n.path)?.hunks[0]?.id
      const status=n.closed?tr('Opgelost'):n.moved?tr('Opnieuw bekijken'):n.type==='question'?tr('Open vraag'):tr('Aanpassing gevraagd')
      return `<article class="desk-card">${chip(status,n.closed?'ok':'warn')}<b>${esc(n.path)}${n.line?' · '+n.side+' '+n.line:''}</b>
        ${n.fragment?'<pre>'+esc(n.fragment)+'</pre>':''}<p>${esc(n.text)}</p><small>${time(n.time)}</small>
        <div class="desk-tools">${live?button('go:'+(n.moved?live:n.hunk),n.moved?tr('Huidig bestand'):tr('Bekijk blok'),'smallbtn'):''}
        ${doc.timeline.some(t=>t.id===n.point)?button('diff:'+n.point+':now',tr('Sinds opmerking'),'smallbtn'):''}
        ${!n.closed&&!n.moved?button('ask:'+n.id,icon('message-square')+tr('Naar chat'),'smallbtn'):''}
        ${button('resolve:'+n.id,n.closed?tr('Heropenen'):tr('Markeer opgelost'),'smallbtn')}</div></article>`
    }
    const selected=get().group
    return `<div class="desk-intro"><h2>${tr('Opmerkingen')}</h2>${selected&&!selected.blocked?button('note:'+selected.ids[0],icon('plus')+tr('Opmerking'),'outline'):''}</div>
      <p>${tr('Alleen jij kunt een opmerking oplossen. Gewijzigde blokken vragen een nieuwe controle.')}</p>
      ${doc.notes.filter(n=>!n.closed).map(display).join('')||empty(tr('Geen open opmerkingen.'))}
      ${doc.notes.some(n=>n.closed)?`<details><summary>${tr('Opgeloste opmerkingen')}</summary>`+doc.notes.filter(n=>n.closed).map(display).join('')+'</details>':''}`
  }

  function timeline(doc){
    const select=doc.timeline.map(t=>option(t.id,time(t.time)+' · '+timelineLabel(t).slice(0,68))).join('')
    const last=doc.timeline.find(t=>t.kind==='approved'&&t.anchor===doc.anchor)
    const current=new Set(doc.files.flatMap(f=>f.hunks.map(h=>h.id))),approved=new Set(doc.approved)
    return `<h2>${tr('Tijdlijn')}</h2><p>${tr('Vergelijk tussenversies van de hele werkmap. Alleen blokken uit de huidige selectie zijn rechtstreeks te openen.')}</p>
      <div class="desk-pair"><div>${field('before-point',tr('Vanaf'),option('base',tr('Git-basis · ')+(doc.base===':index'?'Index':doc.base))+select)}</div>
      <div>${field('after-point',tr('Tot'),option('now',tr('Huidige werkmap'))+select)}</div></div>
      <div class="desk-tools">${button('diff',tr('Vergelijken'),'primary')}${last?button('diff:'+last.id+':now',tr('Sinds laatste goedkeuring')):''}</div>
      <small>${tr('Maximaal 80 lokale momenten per review. Vergelijken vereist dezelfde Git-basis.')}</small>
      ${doc.timeline.map(t=>{
        const start=t.start||t.previous,canCompare=start&&doc.timeline.some(x=>x.id===start&&x.anchor===t.anchor)
        const task=t.kind==='task',backup=t.kind==='backup'
        const ids=(t.ids||[]).filter(id=>current.has(id)),gone=(t.ids||[]).length-ids.length
        const tag=({task:tr('Opdracht'),before:tr('Start'),approved:tr('Goedgekeurd'),observed:tr('Werkmap'),backup:tr('Herstelpunt'),comment:tr('Opmerking'),applied:tr('Git-actie')})[t.kind]||tr('Versie')
        return `<article class="desk-card">${chip(tag,task?'ok':'')}<small>${time(t.time)}${t.provider?' · '+esc(t.provider):''}</small><b>${esc(timelineLabel(t))}</b>
          <small>${t.count}${tr(' bestanden in review · ')}${t.blocks}${tr(' blokken')}${t.blocked?' · '+t.blocked+tr(' afgeschermd'):''}</small>
          ${task?'<small>'+esc(t.paths?.join(' · ')||tr('Geen nieuwe diffblokken'))+`${tr(' · gelijktijdige wijzigingen kunnen meetellen')}</small>`:''}
          ${t.interrupted?chip(tr('Onderbroken · controleer gedeeltelijk werk'),'warn'):''}
          ${task&&t.ids?.length?'<small>'+ids.filter(id=>approved.has(id)).length+tr(' van ')+ids.length+tr(' huidige blokken goedgekeurd')+(gone?' · '+gone+tr(' buiten selectie of vervallen'):'')+'</small><div class="desk-tools">'+links(doc,ids.slice(0,8))+'</div>':''}
          <div class="desk-tools">${canCompare?button('diff:'+start+':'+t.id,task?tr('Opdrachtdiff'):tr('Sinds vorig moment'),'smallbtn'):''}
          ${t.anchor===doc.anchor?button('diff:'+t.id+':now',tr('Tot nu'),'smallbtn'):''}
          ${task&&canCompare&&t.paths?.length?button('preview:undoTask:'+t.id,tr('Opdracht terugdraaien'),'smallbtn'):''}
          ${backup?button('preview:restore:'+t.id,t.index?tr('Index herstellen'):tr('Werkmap herstellen'),'smallbtn'):''}</div></article>`
      }).join('')}`
  }
  function controls(doc){
    const result=(label,r)=>r?`<details><summary>${label} · ${tr(labels[r.state])} ${r.ms?' · '+(r.ms/1000).toFixed(1)+' s':''}</summary><pre>${esc(r.output||tr('Geen uitvoer.'))}</pre></details>`:''
    return `<h2>${tr('Kwaliteitscontroles')}</h2>
      ${tasks.length?`<p>${tr('Voer een controle uit in deze werkmap. Vergelijk met de Git-basis om nieuwe fouten te onderscheiden van bestaande fouten.')}</p>
      ${field('check-task',tr('Projectopdracht'),tasks.map((v,i)=>option(i,v)).join(''))}
      <small>${tr('Gerelateerde testbestanden of testprojecten staan vooraan als Trace ze herkent. De uitkomst geldt alleen voor de uitgevoerde opdracht.')}</small>
      <label class="desk-check"><input id="compare-check" type="checkbox" checked>${tr(' Ook uitvoeren op ')}${esc(doc.base===':index'?tr('de index'):doc.base)}${tr(' in een tijdelijke map')}</label>
      <div class="warning">${icon('triangle-alert')}<span>${tr('Voer alleen code uit van een vertrouwd project. Tests en builds kunnen projectscripts uitvoeren, bestanden wijzigen of verbindingen maken. De tijdelijke basis mist mogelijk lokale afhankelijkheden en instellingen.')}</span></div>
      <div class="desk-tools">${button('runCheck',icon('play')+tr('Controle uitvoeren'),'primary')}</div>`:empty(tr('Geen ondersteund test- of buildcommando gevonden in deze werkmap.'))}
      <h3>${tr('Resultaten')}</h3>
      ${doc.checks.map(c=>`<article class="desk-card">${chip(valid(c,doc)?tr(labels[c.after.state]):tr('Verouderd'),!valid(c,doc)?'warn':c.after.state==='pass'?'ok':'bad')}<b>${esc(c.label)}</b>
      <small>${time(c.time)} · ${c.before?tr(labels[c.delta]):tr('Alleen werkmap')}${c.drift?tr(' · bestanden gewijzigd tijdens controle'):''}</small>
      ${c.ids?'<div class="desk-tools">'+links(doc,c.ids)+'</div>':''}
      ${result(tr('Werkmap'),c.after)}${result(tr('Basis'),c.before)}</article>`).join('')||empty(tr('Nog geen controle uitgevoerd.'))}`
  }
  function git(doc,group){
    return `<h2>${tr('Herstelpunten')}</h2><p>${tr('Goedgekeurde lokale blokken worden meteen gestaged.')}</p>
      <h3>${esc(group?.title||tr('Geen selectie'))}</h3>
      ${group&&!group.blocked?`<p>${tr('Terugdraaien wijzigt de werkmap. Controleer ook de onderdelen die van deze code afhangen.')}</p>
      ${button('preview:revert',icon('undo-2')+tr('Onderdeel terugdraaien'))}
      ${get().hunks.map(h=>row('preview:revert:'+h.id,lineName(h),tr('Blok terugdraaien'))).join('')}`:''}
      <h3>${tr('Herstelpunten')}</h3>${doc.timeline.filter(t=>t.kind==='backup').map(t=>row('preview:restore:'+t.id,timelineLabel(t),time(t.time))).join('')||empty(tr('Nog geen Git-acties uitgevoerd.'))}
      <button type="button" class="outline" data-act="git:home">${tr('Branches en worktrees')}</button>`
  }
  function diff(data,confirm=false){
    return `<h2>${esc(tr(data.label)||tr('Tussenversies vergelijken'))}</h2>
      <p>${data.files.length}${tr(' bestanden')}${data.skipped.length?tr(' · overgeslagen: ')+esc(data.skipped.join(', ')):''}</p>
      ${data.related?.length?`<div class="warning">${tr('Mogelijk geraakt · ')}`+esc(data.related.join(', '))+'</div>':''}
      ${data.files.map(f=>`<details class="desk-patch" open><summary>${esc(f.path)} · ${f.status}</summary><pre>${f.diff.split('\n').map(l=>'<span class="'+(l[0]==='+'?'padd':l[0]==='-'?'pdel':'')+'">'+esc(l)+'</span>').join('\n')}</pre></details>`).join('')||empty(tr('Geen vergelijkbare tekstverschillen.'))}
      <div class="desk-tools confirm-tools">${button(confirm?'git':'timeline',tr('Terug'))}<span class="spacer"></span>
      ${confirm?button('confirm',icon(data.index?'git-pull-request':'undo-2')+(data.index?tr('Index aanpassen'):tr('Werkmap aanpassen')),'primary'):''}</div>`
  }
  function selection(doc,hunks){
    return `<h2>${esc(get().group?.title||tr('Onderdeel'))}</h2><h3>${tr('Opmerkingen en wijzigingen')}</h3>
      ${hunks.map(h=>`<div class="desk-card"><b>${esc(lineName(h))}</b><div class="desk-tools">${button('note:'+h.id,icon('message-square-plus')+tr('Opmerking'))+button('preview:revert:'+h.id,icon('undo-2')+tr('Blok terugdraaien'))}</div></div>`).join('')}
      <div class="desk-tools">${button('preview:revert',tr('Onderdeel terugdraaien'))}${button('notes',tr('Alle opmerkingen'))}</div>`
  }
  async function action(command){
    const [key,a,b]=command.split(':')
    const {doc,group,hunks}=get()
    if(key!=='confirm')op=null
    if(key==='go'){close();return go(a)}
    if(key==='resume'){close();return resume(skipped())}
    if(key==='begin'){close();return begin(reviewSummary(doc).order)}
    if(key==='home')return page(key,home(doc))
    if(key==='external')return page('home',`<h2>${tr('Extern controleren')}</h2><p>${tr('Beoordeel deze bestanden in je Git-client of editor. Ze tellen apart mee in de voortgang.')}</p>`+doc.files.filter(f=>f.omitted).map(f=>'<article class="desk-card"><b>'+esc(f.path)+'</b><small>'+esc(tr(f.omitted))+'</small></article>').join(''))
    if(key==='part')return page('notes',selection(doc,hunks))
    if(key==='notes')return page(key,notes(doc))
    if(key==='note')return page('notes',noteEditor(doc,a))
    if(key==='finding'){
      const point=doc[a].items[Number(b)]
      return page('notes',noteEditor(doc,point.ids[0],point.title+'\n'+point.detail))
    }
    if(key==='saveNote'||key==='resolve'){
      const body=key==='resolve'?{note:a}:{hunk:target,text:$('#note-text').value,type:$('#note-type').value,offset:Number($('#at-line').value)}
      if(key==='saveNote'&&!body.text.trim())throw Error(tr('Schrijf eerst een opmerking.'))
      await run(key==='resolve'?'resolve':'note',body,tr('Opmerking bewaren'))
      return page('notes',notes(get().doc))
    }
    if(key==='ask'){
      const n=doc.notes.find(n=>n.id===a)
      close()
      return ask(n)
    }
    if(key==='assessment'||key==='second'){
      page(key,audit(doc,key))
      $('#source-goal')?.addEventListener('change',e=>{if(e.target.value!=='')$('#intent').value=questions[Number(e.target.value)].slice(0,6000)})
      return
    }
    if(key==='audit'){
      const goal=$('#intent').value.trim(),provider=$('#review-provider').value
      if(a==='assessment'&&!goal)throw Error(tr('Vul de oorspronkelijke opdracht in.'))
      return run(a,{goal,provider},tr('AI-controle'))
    }
    if(key==='timeline')return page(key,timeline(doc))
    if(key==='quality'){
      page(key,empty(tr('Beschikbare controles zoeken…')))
      const target=$('.desk-view')
      tasks=await api('tasks')
      if(target===$('.desk-view')&&$('#dialog').open)page(key,controls(doc))
      return
    }
    if(key==='runCheck'){
      const task=tasks[Number($('#check-task').value)]
      await run('quality',{task,compare:$('#compare-check').checked,confirmed:true},tr('Controles uitvoeren'))
      return page('quality',controls(get().doc))
    }
    if(key==='git')return page(key,git(doc,group))
    if(key==='diff'){
      const id=x=>['now','base'].includes(x)?x:Number(x)
      const data=await run('compare',{from:id(a||$('#before-point').value),to:id(b||$('#after-point').value)},tr('Vergelijken'))
      return page('timeline',diff(data))
    }
    if(key==='preview'){
      const body={action:a,id:group?.id}
      if(a==='revert')body.hunk=b
      if(a==='undoTask'||a==='restore')body.snapshot=Number(b)
      const data=await run('preview',body,tr('Voorvertoning maken'))
      op={...body,token:data.token,confirmed:true}
      return page('git',diff(data,true))
    }
    if(key==='confirm'&&op){
      const params=op
      op=null
      await run('perform',params,tr('Wijziging toepassen'))
      close()
      notify(tr('Uitgevoerd · herstelpunt opgeslagen in de tijdlijn'))
    }
  }
  return {action}
}

export function impactChains(data,doc,{esc,btn,icon}){
  if(!data?.callers)return ''
  function list(rows){
    return rows.map(r=>{
      const file=doc.files.find(f=>f.path===r.path)
      const next=file&&!file.omitted?btn('desk:go:'+file.hunks[0].id,tr('Open diff'),'smallbtn'):''
      const level=r.confidence===2?tr('Statisch verband'):r.confidence===1?tr('Mogelijk verband'):tr('Onzeker')
      return `<details class="impact-node" style="--deep:${r.depth-1}"><summary>${icon('corner-down-right')}<span><b>${esc(r.path)}</b> · ${esc(tr(r.layer))}</span><small>${esc(tr(r.kind))}</small></summary>
        <small>${level} · ${esc(r.via.join(' → '))} → ${esc(r.path)}</small>
        <code>${esc(r.from)}:${r.line} · ${esc(r.source)}</code>${next}</details>`
    }).join('')
  }
  if(!data.callers.length&&!data.dependencies.length&&!data.local?.length)return ''
  return `<section class="impact-chains"><h3>${tr('Doorwerking · ')}${data.callers.length} ${data.callers.length===1?tr('bestand'):tr('bestanden')}</h3>
    ${list(data.callers)||`<small>${tr('Geen verdere koppelingen gevonden.')}</small>`}
    ${data.local?.length?`<details><summary>${tr('Mogelijke verwijzingen binnen het bestand · ')}`+data.local.length+'</summary>'+data.local.map(r=>'<small>'+esc(r.member||r.path)+' → '+esc(r.name)+' · '+esc(r.path)+':'+r.line+'</small>').join('')+'</details>':''}
    ${data.dependencies.length?`<details><summary>${tr('Gebruikte afhankelijkheden · ')}`+data.dependencies.length+'</summary>'+list(data.dependencies)+'</details>':''}
    <small>${data.scannedGraph}${tr(' van ')}${data.totalGraph}${tr(' bestanden · ')}${data.partial?tr('Beperkte selectie. '):''}${tr('Een statisch verband bewijst geen uitvoering. Naam-, route- en tabelmatches zijn aanwijzingen.')}</small></section>`
}
