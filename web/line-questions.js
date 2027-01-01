import {tr} from './i18n.js'

export function lineQuestions({api,esc,message,icon,iconize,startAnalysis,finishAnalysis,contextKey,target,agent}){
  const threads=new Map()
  const box=document.createElement('div')
  box.className='line-question'
  box.popover='auto'
  box.setAttribute('role','dialog')
  document.body.append(box)
  let current,redraw
  function open(source){
    const block=source.closest('[data-block]'),hunk=block?.dataset.block
    const group=hunk&&target(hunk)?.group
    if(!group)return
    const [side,n,end]=(source.dataset.line||source.dataset.act.slice(8)).split(':')
    const from=Number(n),to=Number(end||n)
    const note=source.closest('.line-note')?.querySelector('.line-description')?.textContent||''
    const context=contextKey(),key=JSON.stringify([context,hunk,side,from,to])
    const thread=threads.get(key)||{history:[],draft:''}
    threads.set(key,thread)
    if(threads.size>80)threads.delete(threads.keys().next().value)
    const range=from===to?tr('Regel {n}',{n:from}):tr('Regels {from}–{to}',{from,to})
    const title=(side==='old'?tr('Voorheen'):tr('Nu'))+' · '+range
    const anchor=source.getBoundingClientRect()
    current=thread
    box.setAttribute('aria-label',title)
    const code=source.querySelector('code')?.textContent||note
    box.innerHTML='<header class="row"><b>'+esc(title)+'</b><span class="spacer"></span><button class="icon" aria-label="'+tr('Sluiten')+'">'+icon('x')+'</button></header>'+
      '<code title="'+esc(code)+'">'+esc(code)+'</code><div class="line-replies" aria-live="polite"></div>'+
      '<form><textarea rows="2" maxlength="8000" aria-label="'+tr('Vraag over deze regel')+'" placeholder="'+tr('Stel je vraag…')+'"></textarea>'+
      '<div class="row"><small>'+agent()+' · '+tr('Alleen lezen')+'</small><span class="spacer"></span><button class="send" aria-label="'+tr('Vraag versturen')+'">'+icon('arrow-up')+'</button></div></form>'
    const field=box.querySelector('textarea'),form=box.querySelector('form')
    field.value=thread.draft
    field.oninput=()=>thread.draft=field.value
    box.querySelector('header button').onclick=()=>box.hidePopover()
    const draw=()=>{
      if(current!==thread)return
      const replies=box.querySelector('.line-replies')
      replies.innerHTML=thread.history.map(({q,a})=>'<div class="bubble">'+esc(q)+'</div><div>'+message(a)+'</div>').join('')+
        (thread.pending?'<div class="bubble">'+esc(thread.pending)+'</div><small>'+tr('Agent bezig')+'…</small>':'')+
        (thread.error?'<div role="alert">'+esc(thread.error)+'</div>':'')
      const latest=replies.lastElementChild?.previousElementSibling
      replies.scrollTop=latest?latest.getBoundingClientRect().top-replies.getBoundingClientRect().top+replies.scrollTop-8:0
      form.querySelector('button').disabled=!!thread.pending
      box.style.left=Math.max(10,Math.min(innerWidth-box.offsetWidth-10,anchor.left+12))+'px'
      const below=anchor.bottom+6
      box.style.top=Math.max(10,below+box.offsetHeight<innerHeight-10?below:Math.min(anchor.top-box.offsetHeight-6,innerHeight-box.offsetHeight-10))+'px'
    }
    redraw=()=>{
      if(current!==thread)return
      if(thread.error)field.value=thread.draft
      draw()
    }
    form.onsubmit=async e=>{
      e.preventDefault()
      const question=field.value.trim()
      if(!question||thread.pending)return
      field.focus()
      if(contextKey()!==context||!target(hunk)){box.hidePopover();return}
      const task=startAnalysis(key,title)
      thread.pending=question
      thread.error=''
      field.value=thread.draft=''
      draw()
      try{
        const line={side,from,to,note,history:thread.history.slice(-6)}
        const {answer}=await api('explain',{taskId:task.id,id:group.id,hunk,line,question})
        thread.history.push({q:question,a:answer})
        if(thread.history.length>12)thread.history.shift()
      }catch(error){
        thread.error=error.message
        if(!thread.draft)thread.draft=question
      }finally{
        thread.pending=''
        finishAnalysis(task)
        if(current===thread)redraw()
      }
    }
    field.onkeydown=e=>{
      if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();form.requestSubmit()}
    }
    iconize()
    box.showPopover()
    draw()
    field.focus()
  }
  document.addEventListener('click',e=>{
    const source=e.target.closest('[data-line],[data-act^="askLine:"]')
    if(!source||!source.closest('.annotated-lines')||!window.getSelection().isCollapsed)return
    open(source)
  })
  document.addEventListener('keydown',e=>{
    if(box.matches(':popover-open')){e.stopPropagation();return}
    const row=e.target.closest('.annotated-lines [data-line]')
    if(!row)return
    if(e.key==='Enter'&&!e.ctrlKey){e.preventDefault();open(row)}
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault()
      const rows=[...row.closest('.annotated-lines').querySelectorAll('[data-line]')]
      const next=rows[rows.indexOf(row)+(e.key==='ArrowDown'?1:-1)]
      if(next){row.tabIndex=-1;next.tabIndex=0;next.focus()}
    }
  })
}
