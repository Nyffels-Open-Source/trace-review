import {tr,groupTitle,diffHeading} from './i18n.js'
import {codeRenderer,fileSections} from './diff.js'
import {fileLabel,fileSuffix,oneSided} from './review.js'

// Keep two lanes beside the native scrollbar. A replacement can occupy the
// same pixel in both lanes, especially in split view or in a long file.
function markChanges(sheet){
  const scroll=sheet.closest('.scroll')
  const tools=sheet.parentElement.querySelector('.code-tools')
  const rail=document.createElement('div')
  rail.className='change-rail'
  rail.setAttribute('role','toolbar')
  rail.setAttribute('aria-orientation','vertical')
  rail.setAttribute('aria-label',tr('Wijzigingen in dit bestand'))
  // One tab stop, even in a file with hundreds of changes.
  rail.addEventListener('focusin',event=>{
    rail.querySelector('[tabindex="0"]').tabIndex=-1
    event.target.tabIndex=0
  })
  rail.addEventListener('keydown',event=>{
    const mark=event.target
    const next=event.key==='ArrowDown'?mark.nextElementSibling:event.key==='ArrowUp'?mark.previousElementSibling:null
    if(!next)return
    event.preventDefault()
    next.focus({preventScroll:true})
  })
  const last={},runs=[]
  const position=row=>row.getBoundingClientRect().top-scroll.getBoundingClientRect().top+scroll.scrollTop
  for(const cell of sheet.querySelectorAll('.code-cell.removed,.code-cell.added')){
    const row=cell.closest('.code-pair')||cell
    const removed=cell.classList.contains('removed')
    const kind=removed?'removed':'added'
    if(last[kind]?.end===row.previousElementSibling){
      last[kind].end=row
      continue
    }
    const mark=document.createElement('button')
    mark.type='button'
    mark.tabIndex=runs.length?-1:0
    mark.className=kind
    const line=cell.querySelector('span:not(:empty)').textContent
    mark.title=(removed?tr('Verwijderd · oude regel '):tr('Toegevoegd · nieuwe regel '))+line
    mark.setAttribute('aria-label',mark.title)
    mark.addEventListener('click',()=>{
      const top=tools.offsetHeight
      scroll.scrollTop=position(row)-top-Math.max(0,scroll.clientHeight-top)*.3
    })
    rail.append(mark)
    last[kind]={first:row,end:row,mark}
    runs.push(last[kind])
  }
  if(!runs.length)return
  // Measure only run boundaries, after layout. Heights can change when code
  // wraps, an explanation opens or distant context finishes rendering.
  const resize=new ResizeObserver(()=>{
    if(!sheet.isConnected||!scroll.clientHeight)return
    const track=scroll.clientHeight
    const scale=track/scroll.scrollHeight
    const origin=scroll.getBoundingClientRect().top-scroll.scrollTop
    for(const run of runs){
      const start=(run.first.getBoundingClientRect().top-origin)*scale
      const end=(run.end.getBoundingClientRect().bottom-origin)*scale
      run.height=Math.min(track,Math.max(8,end-start))
      run.top=Math.max(0,Math.min(track-run.height,(start+end-run.height)/2))
    }
    for(const {mark,top,height} of runs){
      mark.style.top=top+'px'
      mark.style.height=height+'px'
    }
  })
  resize.observe(scroll)
  for(const child of scroll.children)resize.observe(child)
  scroll.prepend(rail)
  return ()=>{resize.disconnect();rail.remove()}
}

export function createCodeView({api,esc,icon,iconize,btn,tally,report,explanations,onFile,onApproval=()=>{}}){
  let full=localStorage.codeExtent!=='changes',temporaryFull=false
  let split=localStorage.codeLayout==='split'
  let onlyOpen=false,active='',cache,expanded=false,current,prefer=''
  const screenClass='code-expanded'

  function screen(on){
    if(expanded===on)return
    expanded=on
    document.body.classList.toggle(screenClass,on)
    document.body.classList.remove('list-open','chat-open')
    const button=document.querySelector('[data-act="code:screen"]')
    if(button){
      button.innerHTML=screenText()
      button.setAttribute('aria-pressed',String(on))
      iconize()
    }
    api('codeFullScreen',{enabled:on}).catch(error=>{
      if(on&&expanded){
        expanded=false
        document.body.classList.remove(screenClass)
        if(button?.isConnected){button.innerHTML=screenText();button.setAttribute('aria-pressed','false');iconize()}
      }
      report(error)
    })
  }
  function screenText(){
    return expanded?icon('minimize')+`<span>${tr('Verkleinen')}</span>`:icon('maximize')+`<span>${tr('Schermvullend')}</span>`
  }
  function reset(path=''){
    if(temporaryFull){full=localStorage.codeExtent!=='changes';temporaryFull=false}
    active=''
    prefer=path
    onlyOpen=false
    cache=null
  }
  function restoreScroll(offset){
    if(!current?.el.isConnected)return
    // The full file may still be waiting for its Git blob.
    current.scroll=offset
    current.el.closest('.scroll').scrollTop=offset
  }
  const pressed=(key,text,on)=>`<button type="button" data-act="code:${key}" aria-pressed="${on}">${text}</button>`
  const toggle=(label,a,b)=>`<div class="code-choice" role="group" aria-label="${label}">${a}${b}</div>`
  const optionTitle=f=>esc(f.oldPath?f.oldPath+' → '+f.path:f.path)+fileSuffix(f)
  const columns=doc=>split?`<div class="code-columns"><b>${tr('Voor · ')}${doc.pull?doc.pull.anchor.slice(0,8):esc(doc.base===':index'?'Index':doc.base)}</b><b>${doc.pull?'PR #'+doc.pull.number+' · '+doc.pull.head.slice(0,8):tr('Na · Werkmap')}</b></div>`:''
  function block(h,doc,g,render,whole=full){
    const mine=g.ids.includes(h.id),done=doc.approved.includes(h.id)
    const actions=(mine?btn('desk:note:'+h.id,icon('message-square-plus'),'icon smallbtn',tr('Opmerking op regel of blok'))+btn('scope:'+h.id,icon('message-square-text'),'icon smallbtn',tr('Bespreek blok')):'')+
      (mine&&g.ids.length===1&&!done?btn('hunk:'+h.id,icon('check'),'icon smallbtn block-check',tr('Blok goedkeuren')):btn('hunk:'+h.id,icon(done?'undo-2':'check')+(done?tr('Blok heropenen'):tr('Blok goedkeuren')),'smallbtn'))
    const owner=mine?'':esc(groupTitle(doc.groups.find(other=>other.ids.includes(h.id))))
    const blocks=doc.files.find(f=>f.hunks.includes(h)).hunks
    const position=tr('Blok ')+(blocks.indexOf(h)+1)+tr(' van ')+blocks.length
    const tag=position+(done?' · '+icon('circle-check')+tr('Goedgekeurd'):'')+(mine?'':' · '+tr('Ander onderdeel · ')+owner)
    const heading=whole&&h.lines.length?'':`<div class="hunk">${esc(diffHeading(h))}</div>`
    return `<section class="code-block ${mine?'mine':'other'}" data-block="${h.id}">
      ${heading}<div class="patch-tools"><span>${tag}</span>${explanations.button(h.id)}${actions}</div>${explanations.slot(h.id)}<div class="annotated-lines" data-layout="${render.split?'split':'unified'}">${render.changes(h,explanations.inline(h.id))}</div></section>`
  }

  function scrollToBlock(container,id){
    const target=container.querySelector('[data-block="'+CSS.escape(id)+'"]')
    const scroll=container.closest('.scroll')
    if(!target||!scroll)return
    const space=container.querySelector('.code-tools').offsetHeight+32
    const y=target.getBoundingClientRect().top-scroll.getBoundingClientRect().top+scroll.scrollTop
    scroll.scrollTop=y<scroll.clientHeight*.65?0:Math.max(0,y-space-scroll.clientHeight*.15)
  }

  // Keep the entire file scrollable, even for long files. Populate unchanged
  // runs close to the viewport and reserve their natural single-line height.
  let observer,removeMarks
  function fileBlocks(file){
    if(!file.layout)return file.hunks
    const byId=new Map(file.hunks.map(h=>[h.id,h]))
    return file.layout.map(entry=>entry.hidden?entry:byId.get(entry))
  }
  function mountFile(container,base,file,doc,g,render){
    const sections=fileSections(base,fileBlocks(file))
    const html=[]
    for(const s of sections){
      if(s.hidden){html.push(`<div class="scope-gap">${tr('Diffblok buiten deze selectie')}</div>`);continue}
      if(s.hunk){html.push(block(s.hunk,doc,g,render));continue}
      for(let from=s.old;from<s.end;from+=100){
        const length=Math.min(100,s.end-from)
        html.push(`<div class="code-context" data-old="${from}" data-now="${s.now+from-s.old}" data-length="${length}" style="height:${length*22}px"></div>`)
      }
    }
    container.innerHTML=html.join('')
    const fill=el=>{
      const {old,now,length}=el.dataset
      const rows=[]
      for(let i=0;i<Number(length);i++)rows.push(render.context(Number(old)+i,Number(now)+i,base[Number(old)+i-1]))
      el.innerHTML=rows.join('')
      el.style.height=''
    }
    if(base.length<=3000)container.querySelectorAll('.code-context').forEach(fill)
    else{
      observer=new IntersectionObserver((entries,self)=>{
        for(const entry of entries)if(entry.isIntersecting){
          self.unobserve(entry.target)
          fill(entry.target)
        }
      },{root:container.closest('.scroll'),rootMargin:'1800px 0px'})
      container.querySelectorAll('.code-context').forEach(el=>observer.observe(el))
    }
  }

  function show(el,doc,g,jump=false){
    observer?.disconnect()
    removeMarks?.()
    removeMarks=undefined
    const files=doc.files.filter(f=>g.paths.includes(f.path))
    const list=files.flatMap(f=>f.hunks.filter(h=>g.ids.includes(h.id)&&(full||!onlyOpen||!doc.approved.includes(h.id))))
    if(prefer){
      const candidates=files.find(f=>f.path===prefer)?.hunks.filter(h=>list.includes(h))||[]
      active=(candidates.find(h=>!doc.approved.includes(h.id))||candidates[0])?.id||''
      jump=!!active
      prefer=''
    }
    if(!list.some(h=>h.id===active))active=(list.find(h=>!doc.approved.includes(h.id))||list[0])?.id||''
    const index=list.findIndex(h=>h.id===active)
    const file=files.find(f=>f.hunks.some(h=>h.id===active))
    if(file)onFile(file.path)
    current={el,doc,g,files,list,index}
    onApproval(null)
    function ready(){
      if(!file||file.layout||file.omitted||file.hunks.length<2)return
      const pending=file.hunks.filter(h=>!doc.approved.includes(h.id))
      if(!pending.length)return
      const complete=whole||files.length===1&&pending.every(h=>list.includes(h))
      onApproval({path:file.path,ids:pending.map(h=>h.id),complete})
    }
    const single=file&&oneSided(file)
    const whole=full||single
    const render=codeRenderer(esc,split&&!single)
    const selection=files.length>1?`<select aria-label="${tr('Bestand kiezen')}" id="code-file">${files.map((f,i)=>`<option value="${i}" ${file===f?'selected':''}>${optionTitle(f)}</option>`).join('')}</select>`:`<b>${fileLabel(file||files[0],esc)}</b>`
    const nav=list.length>1?`<div class="code-step">${btn('code:prev',icon('chevron-up'),'icon',tr('Vorig blok'))}<span>${index+1} / ${list.length}</span>${btn('code:next',icon('chevron-down'),'icon',tr('Volgend blok'))}</div>`:''
    const filter=whole?'':pressed('filter',icon('list-filter')+tr('Alleen open'),onlyOpen)
    const view=single?'':`<details class="view-options"><summary>${icon('sliders-horizontal')}${tr('Weergave')}${icon('chevron-down')}</summary>
      <div>${toggle(tr('Inhoud'),pressed('changes',tr('Wijzigingen'),!full),pressed('full',tr('Heel bestand'),full))}
      ${toggle(tr('Vergelijking'),pressed('unified',icon('rows-2')+tr('Onder elkaar'),!split),pressed('split',icon('columns-2')+tr('Naast elkaar'),split))}
      ${filter}</div></details>`
    el.innerHTML=`<div class="code-tools">
      <div class="code-settings ${whole?'filename':''}">
      ${whole?icon('file-code-2')+selection+tally(file.additions,file.deletions):'<b>'+tr('Wijzigingen')+'</b>'}
      ${g.ids.length>1?explanations.button():''}${nav}${view}
      <button type="button" data-act="code:screen" title="${tr('Schermvullend wisselen (F11)')}" aria-pressed="${expanded}">${screenText()}</button>
      </div>${whole&&!single?columns(doc):''}</div>${explanations.slot()}
      <div class="code-sheet ${single?'one-sided':split?'split':''}"></div>`
    const slot=el.querySelector('.code-sheet')
    if(single){
      // A file addition or deletion already contains every line on its only side.
      slot.innerHTML=fileBlocks(file).map(entry=>entry.hidden?
        `<div class="scope-gap">${tr('Diffblok buiten deze selectie')}</div>`:
        block(entry,doc,g,render,true)).join('')
      ready()
      iconize()
      scrollToBlock(el,active)
      return
    }
    if(!full){
      slot.innerHTML=list.map(h=>{
        const f=files.find(f=>f.hunks.includes(h))
        const singlePatch=oneSided(f)
        return `<article class="patch${singlePatch?' one-sided':''}"><div class="filename">${icon('file-code-2')}<b>${fileLabel(f,esc)}</b>${tally(h.add,h.del)}</div>${singlePatch?'':columns(doc)}${block(h,doc,g,singlePatch?codeRenderer(esc,false):render,singlePatch)}</article>`
      }).join('')||`<div class="emptybox">${tr('Alle blokken zijn al goedgekeurd.')}</div>`
      ready()
      iconize()
      if(jump)scrollToBlock(el,active)
      return
    }
    const key=JSON.stringify([doc.root,doc.revision,file.path,file.oldOid])
    if(cache?.key!==key)cache={key,result:api('fileBase',{hunk:active})}
    const draw=base=>{
      if(!slot.isConnected)return
      cache={key,base}
      mountFile(slot,base,file,doc,g,render)
      ready()
      iconize()
      removeMarks=markChanges(slot)
      if(current?.el===el&&current.scroll!==undefined)restoreScroll(current.scroll)
      else scrollToBlock(el,active)
    }
    const failure=err=>{
      if(!slot.isConnected)return
      cache=null
      slot.innerHTML=`<div class="warning">${esc(err.message)} ${btn('code:changes',tr('Toon wijzigingen'),'smallbtn')}</div>`
    }
    if(cache.base){
      try{draw(cache.base)}catch(err){failure(err)}
    }else{
      slot.innerHTML='<div class="loading" role="status">'+icon('loader-circle')+`${tr('Bestand laden…')}</div>`
      iconize()
      cache.result.then(draw).catch(failure)
    }
  }
  function action(key,fileIndex){
    if(!current?.el.isConnected)return
    const {el,doc,g,list,index,files}=current
    if(key==='screen')return screen(!expanded)
    if(key==='full'||key==='changes'){
      full=key==='full'
      temporaryFull=false
      localStorage.codeExtent=key
    }else if(key==='unified'||key==='split'){
      split=key==='split'
      localStorage.codeLayout=key
    }else if(key==='filter')onlyOpen=!onlyOpen
    else if(key==='file'){
      onlyOpen=false
      active=files[fileIndex].hunks.find(h=>g.ids.includes(h.id))?.id
    }
    else if(key==='prev'||key==='next')active=list[(index+(key==='next'?1:-1)+list.length)%list.length].id
    show(el,doc,g,true)
    if(['changes','full','unified','split','filter'].includes(key)){
      el.querySelector('.view-options summary')?.focus({preventScroll:true})
      return
    }
    el.querySelector(key==='file'?'#code-file':'[data-act="code:'+key+'"]')?.focus({preventScroll:true})
  }
  function leave(){
    observer?.disconnect()
    removeMarks?.()
    removeMarks=undefined
    current=null
    screen(false)
  }
  function showFile(){
    if(!current?.el.isConnected||full)return
    temporaryFull=true
    full=true
    show(current.el,current.doc,current.g)
  }
  function jump(id){
    if(!current?.el.isConnected||!current.g.ids.includes(id))return
    active=id
    onlyOpen=false
    show(current.el,current.doc,current.g,true)
  }
  function refreshMarks(){
    if(!removeMarks)return
    removeMarks()
    removeMarks=markChanges(current.el.querySelector('.code-sheet'))
  }
  return {refreshMarks,show,showFile,action,reset,leave,screen,restoreScroll,jump,get active(){return active},get expanded(){return expanded}}
}
