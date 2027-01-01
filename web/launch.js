import {tr} from './i18n.js'

const active=s=>['ready','external','process'].includes(s.status)
const states={ready:'Actief',process:'Proces actief',off:'Gestopt',conflict:'Poort bezet.',external:'Extern',failed:'Mislukt',starting:'Starten…',stopping:'Stoppen…'}
export function launchLabel(status){
  const total=status.services.length,count=status.services.filter(active).length
  if(status.busy)return tr('Bezig')+' '+count+'/'+total
  if(status.changed)return tr('Opnieuw controleren')
  if(!count)return tr('Start project')
  return (count===total?tr('Actief'):tr('Start ontbrekende'))+' '+count+'/'+total
}
export function projectPanel({api,btn,esc,icon,iconize,dialog,modal,notice,message,get}){
  let root,state={services:[]},preparing=false,setup,editing,loading=false,sequence=0,advice='',filter='',logName
  const menu=document.createElement('section')
  menu.className='launch-menu'
  menu.popover='auto'
  document.body.append(menu)
  const call=(action,data={})=>api('project',{action,...data})
  const button=(key,text,glyph,cls='outline',disabled=false)=>btn('launch:'+key,(glyph?icon(glyph):'')+text,cls,'',disabled)
  const tool=(key,glyph,label,disabled=false)=>btn('launch:'+key,icon(glyph),'icon',tr(label),disabled)
  const running=()=>state.services.some(s=>s.managed)
  function bar(){
    const label=preparing?tr('Project voorbereiden…'):launchLabel(state)
    const full=state.services.length&&state.services.every(active)
    return btn('launch:main',icon(preparing?'loader-circle':full?'circle-check':'play')+'<span>'+label+'</span>','launch-main',label,state.busy||preparing)+
      btn('launch:menu',icon('chevron-down'),'launch-more',tr('Projectservices'))
  }
  function top(){
    const {doc}=get()
    if(!doc||doc.pull)return ''
    if(root!==doc.root){
      root=doc.root;sequence++;preparing=false;state={services:[]};setup=null;advice='';menu.hidePopover()
      queueMicrotask(()=>refresh().catch(()=>{}))
    }
    return '<div id="launch">'+bar()+'</div>'
  }
  function render(){
    const el=document.querySelector('#launch')
    if(!el||get().doc?.root!==root)return
    const selected=el.querySelector(':focus')?.dataset.act
    el.innerHTML=bar()
    if(selected)el.querySelector('[data-act="'+selected+'"]')?.focus({preventScroll:true})
    if(menu.matches(':popover-open')){
      const focus=menu.querySelector(':focus')?.dataset.act
      const available=s=>active(s)&&/^https?:/.test(s.url)
      const frontend=state.services.findIndex(s=>available(s)&&/frontend|client|webapp|^ui$|^npm /i.test(s.name+' '+s.cmd)&&!/api|backend/i.test(s.name))
      const web=frontend>=0?frontend:state.services.findIndex(available)
      const list=state.services.map((s,i)=>`<article>
        <div class="row"><i class="launch-dot ${s.status}"></i><b>${esc(s.name)}</b><small>${tr(states[s.status])}</small><span class="spacer"></span>
          ${s.managed?tool('restart:'+i,'rotate-cw','Herstarten',state.busy)+tool('stop:'+i,'square','Stop'):s.status!=='external'&&s.cmd!=='external'?tool('start:'+i,'play',s.error?'Opnieuw proberen':'Starten',state.busy||s.status==='conflict'):''}
          ${tool('logs:'+i,'scroll-text','Bekijk logs')}</div>
        ${s.url&&active(s)&&s.url.startsWith('http')?button('open:'+i,esc(s.url),'external-link','smallbtn'):`<code>${esc(s.url||s.cmd)}</code>`}
        ${s.changed?'<small>'+tr('Code gewijzigd · herstart indien nodig')+'</small>':''}
        ${s.error?'<div role="alert">'+esc(tr(s.error))+'</div>':''}</article>`).join('')
      menu.innerHTML=`<header class="row"><b>${tr('Projectservices')}</b><span class="spacer"></span>${tool('edit','settings-2','Startinstellingen',state.busy||running())}</header>
        ${state.changed?'<p>'+tr('Startconfiguratie gewijzigd. Controleer de opdrachten opnieuw.')+'</p>':''}
        ${list||'<p>'+tr('Trace stelt je project automatisch in bij de eerste start.')+'</p>'}
        <footer class="row">${web>=0?button('open:'+web,tr('Open applicatie'),'external-link','primary'):''}
        ${!state.token||state.changed&&!running()?button('main',tr('Start project'),'play','primary',state.busy||preparing):!state.services.every(active)?button('start',tr('Start ontbrekende'),'play','outline',state.busy):''}
        ${running()||state.busy?button('restart',tr('Alles herstarten'),'rotate-cw','outline',state.busy)+button('stop',tr('Stop alles'),'square'):''}</footer>
        <small>${tr('Alleen Trace-processen stoppen bij afsluiten. Externe services blijven actief.')}</small><small>/project status · /project restart Frontend</small>`
      if(focus)menu.querySelector('[data-act="'+CSS.escape(focus)+'"]')?.focus({preventScroll:true})
      const bounds=el.getBoundingClientRect()
      menu.style.left=Math.max(8,Math.min(bounds.left,innerWidth-menu.offsetWidth-8))+'px'
      menu.style.top=bounds.bottom+8+'px'
    }
    iconize()
  }
  async function refresh(){
    if(!root||root!==get().doc?.root||get().doc.pull||loading)return
    const id=sequence
    loading=true
    try{
      const data=await call('status')
      if(sequence!==id)return
      const changed=JSON.stringify(data)!==JSON.stringify(state)
      state=data
      if(changed)render()
    }finally{loading=false}
  }
  setInterval(()=>{
    if(!get().active||document.hidden)return
    refresh().catch(()=>{})
    if(modal.open&&modal.querySelector('#launch-logs'))logs().catch(()=>{})
  },2500)
  function show(){
    if(!menu.matches(':popover-open'))menu.showPopover()
    render()
  }
  const fields=()=>({name:tr('Naam'),dir:tr('Werkmap'),cmd:tr('Startcommando'),url:tr('Lokale URL of TCP-poort'),path:tr('Controlepad'),check:tr('Verwachte antwoordtekst'),depends:tr('Start na (namen met komma)'),env:tr('Poorten, URL’s en databasenaam')})
  const hints={name:'Frontend',dir:'.',cmd:'npm run dev',url:'http://localhost:5173',path:'/health',check:'Webshop',depends:'API, Database',env:'PORT=5173 API_URL=http://localhost:5080'}
  function read(){
    editing=[...modal.querySelectorAll('.launch-form article')].map(row=>Object.fromEntries([...row.querySelectorAll('input')].map(input=>[input.name,input.value.trim()])))
  }
  function editor(review=false){
    const labels=fields()
    const items=review?setup.order.map(name=>editing.find(s=>s.name===name)):editing
    const rows=items.map((s,i)=>{
      const choice=setup.options.find(o=>(o.cmd===s.cmd||s.cmd.startsWith(o.cmd+' -- '))&&o.dir===s.dir)
      return `<article><div class="row"><b>${i+1} · ${esc(s.name||tr('Service'))}</b><span class="spacer"></span>
        ${review?'':tool('remove:'+i,'trash-2','Verwijderen')}</div>
        <div class="launch-fields">${Object.keys(labels).map(k=>review?
          !s[k]||k==='name'?'':'<div class="launch-'+k+'"><small>'+labels[k]+'</small><code>'+esc(s[k])+'</code></div>':
          `<label class="launch-${k}">${labels[k]}<input name="${k}" maxlength="320" placeholder="${esc(hints[k])}" value="${esc(s[k])}"></label>`).join('')}</div>
        ${choice?.detail?'<code>'+esc(choice.detail)+'</code>':''}
        ${s.cmd.startsWith('docker ')?'<p>'+tr('Eigen tijdelijke container, met servicepoorten en bestaande volumekoppelingen. Controleer je database.')+' '+esc(setup.project)+'</p>':''}</article>`
    }).join('')
    const add=`<div class="row"><select id="launch-choice" aria-label="${tr('Service')}"><option value="">${tr('Zelf instellen')}</option>${setup.options.map((o,i)=>`<option value="${i}">${esc(o.dir+' · '+o.cmd)}</option>`).join('')}</select>${button('add',tr('Toevoegen'),'plus')}</div>`
    dialog(tr('Startinstellingen'),`<section class="launch-form">
      <small>${esc(root)}</small><p>${tr('Start alleen vertrouwde code. Opdrachten draaien met je lokale rechten. Vul geen geheimen in.')}</p>
      ${review?'':`<details><summary>${tr('Poorten en afhankelijkheden')}</summary><p>${tr('De URL controleert bereikbaarheid. Stel de echte poort ook in via het commando of de omgeving. Met antwoordtekst kan Trace een externe HTTP-service herkennen. Gebruik external voor een bestaande database met tcp://127.0.0.1:5432.')}</p>
      ${setup.hints.map(h=>'<code>'+esc(h.path+' · '+h.values.join(' · '))+'</code>').join('')}</details>`}
      ${rows}${review?'':add}<div id="launch-advice">${advice?message(advice):''}</div>
      <footer class="row">${review?button('back',tr('Terug')):button('ai',tr('Analyseer met AI'),'sparkles')}
      <span class="spacer"></span>${review?button('approve',tr('Goedkeuren en starten'),'play','primary'):button('preview',tr('Opdrachten controleren'),'arrow-right','primary',!editing.length)}</footer>
    </section>`)
  }
  async function logs(){
    const box=modal.querySelector('#launch-logs')
    const result=await call('logs',{name:logName})
    if(!box?.isConnected)return
    const bottom=box.scrollTop+box.clientHeight>=box.scrollHeight-20
    box.textContent=result.logs.split('\n').filter(l=>l.toLowerCase().includes(filter.toLowerCase())).join('\n')||tr('Nog geen logs.')
    if(bottom)box.scrollTop=box.scrollHeight
  }
  async function prepare(){
    if(preparing)return
    menu.hidePopover()
    const ticket=++sequence
    preparing=true
    render()
    try{
      const result=await call('prepare',{provider:get().agent})
      if(ticket!==sequence||get().doc?.root!==root||get().doc.pull)return
      if(modal.open)return notice(tr('Klik opnieuw op Start project.'))
      if(!result.services.length){
        dialog(tr('Start project'),'<p>'+tr('Geen startbare service gevonden.')+'</p>'+button('edit',tr('Startinstellingen'),'settings-2'))
        return
      }
      setup=result;editing=result.services;advice=''
      const rows=result.order.map(name=>{
        const s=editing.find(item=>item.name===name)
        const script=result.options.find(o=>o.cmd===s.cmd&&o.dir===s.dir)?.detail
        const details=[s.dir,s.cmd,script,s.url,s.path,s.env].filter(Boolean).map(esc).join(' · ')
        return '<div class="launch-summary"><b>'+esc(name)+'</b><code>'+details+'</code></div>'
      }).join('')
      dialog(tr('Start project'),'<section class="launch-form launch-quick"><p>'+
        tr(result.ai?'AI heeft je project ingesteld.':'Trace heeft je project lokaal ingesteld.')+' '+
        tr('Bevestig één keer om deze opdrachten lokaal uit te voeren.')+'</p>'+rows+
        '<footer class="row">'+button('closeQuick',tr('Annuleren'),null,'ghost')+'<span class="spacer"></span>'+
        button('approve',tr('Vertrouwen en starten'),'play','primary')+'</footer></section>')
    }finally{
      if(ticket===sequence){preparing=false;render()}
    }
  }
  async function action(key,index){
    const service=state.services[index],name=service?.name
    const id=root
    if(!id||get().doc?.pull||get().doc?.root!==id)return
    if(key==='closeQuick')return modal.close()
    if(key==='menu'){show();return refresh()}
    if(key==='main'){
      await refresh()
      if(id!==root)return
      if(!state.token||state.changed&&!running())return prepare()
      else if(state.services.every(active)||state.changed)return show()
      else key='start'
    }
    if(key==='edit'){
      if(preparing)return
      menu.hidePopover()
      const result=await call('inspect')
      if(id!==root)return
      setup=result;editing=result.services;advice=''
      return editor()
    }
    if(key==='remove'||key==='add'){
      read()
      if(key==='remove')editing.splice(index,1)
      else editing.push(setup.options[modal.querySelector('#launch-choice').value]||{name:'',dir:'.',cmd:''})
      editor()
      if(key==='add')modal.querySelector('article:last-of-type input')?.focus()
      return
    }
    if(key==='back')return editor()
    if(key==='preview'||key==='approve'){
      if(key==='preview')read()
      const result=await call(key==='preview'?'preview':'save',{services:editing,stamp:setup.stamp,previous:setup.previous,token:setup.token,confirmed:key==='approve'})
      if(id!==root||!modal.open||!modal.querySelector('.launch-form'))return
      if(key==='preview'){setup.token=result.token;setup.order=result.order;return editor(true)}
      modal.close();state=result;key='start'
    }
    if(key==='logs'){
      menu.hidePopover()
      logName=name;filter=''
      dialog(tr('Bekijk logs')+' · '+name,`<div class="launch-form"><input id="launch-filter" placeholder="${tr('Logs filteren')}"><pre id="launch-logs"></pre><div id="launch-advice"></div><div class="row">${button('diagnose',tr('Los op met AI'),'sparkles')}${service.error?button('retry:'+index,tr('Opnieuw proberen'),'play'):''}</div></div>`)
      modal.querySelector('#launch-filter').oninput=e=>{filter=e.target.value;logs().catch(()=>{})}
      return logs()
    }
    if(key==='ai'||key==='diagnose'){
      const box=modal.querySelector('#launch-advice')
      box.textContent=tr('Agent bezig')
      const result=await call('advice',{confirmed:true,name:key==='diagnose'?logName:undefined})
      if(box.isConnected){advice=result.answer;box.innerHTML=message(advice);box.scrollIntoView({block:'nearest'})}
      return
    }
    if(key==='open')return call('open',{name})
    if(key==='retry'){modal.close();key='start'}
    if(!['start','stop','restart'].includes(key)||!state.token)return
    const ticket=++sequence
    state.busy=true
    render()
    try{
      const result=await call(key,{name,confirmed:true,token:state.token})
      if(ticket!==sequence)return
      state=result
      if(key!=='stop'&&state.services.some(s=>s.error||s.status==='conflict'))show()
    }catch(error){
      if(ticket!==sequence)throw error
      await refresh()
      if(key==='start'&&state.changed&&!running())return prepare()
      throw error
    }finally{
      if(ticket===sequence){state.busy=false;render();refresh().catch(()=>{})}
    }
  }
  async function command(text){
    const context=root
    await refresh()
    if(root!==context)return
    const [,op='status',...words]=text.split(/\s+/)
    if(op==='status')return show()
    const page=op==='open'&&words.at(-1)?.startsWith('/')?words.pop():undefined
    const label=words.join(' ').toLowerCase()
    const index=label?state.services.findIndex(s=>s.name.toLowerCase()===label):undefined
    if(!['open','start','stop','restart'].includes(op)||index===-1||op==='open'&&!label)return show()
    if(!state.token)return op==='start'?action('main'):show()
    if(op==='open')return call('open',{name:state.services[index].name,page})
    return action(op,index)
  }
  return {top,action,command}
}
