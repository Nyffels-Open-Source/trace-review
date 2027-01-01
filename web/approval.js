import {tr} from './i18n.js'

// Keep the original controls intact so a rejected request can be retried
// without rebuilding the diff or losing its scroll position.
export async function withApprovalFeedback(review,hunk,undo,submit){
  const controls=review.querySelectorAll('[data-act="approve"],[data-act="next"],[data-act^="hunk:"],[data-act^="acceptExplanation:"]')
  const saved=[]
  const labels=[]
  const pending=undo?tr('Heropenen…'):tr('Goedkeuren…')
  try{
    for(const button of controls){
      const action=button.dataset.act
      const selected=action==='approve'||action==='acceptExplanation:'+(hunk||'all')||action==='hunk:'+hunk
      const disabled=button.disabled
      saved.push(()=>{button.disabled=disabled})
      button.disabled=true
      if(!selected)continue
      const original=button.innerHTML,title=button.getAttribute('title'),label=button.getAttribute('aria-label')
      const width=button.style.minWidth
      saved.push(()=>{
        button.innerHTML=original
        button.style.minWidth=width
        delete button.dataset.approval
        button.removeAttribute('aria-busy')
        for(const [key,value] of [['aria-label',label],['title',title]]){
          if(value===null)button.removeAttribute(key)
          else button.setAttribute(key,value)
        }
      })
      if(action==='approve')button.style.minWidth=button.offsetWidth+'px'
      const update=(phase,text)=>{
        button.dataset.approval=phase
        button.setAttribute('aria-busy',String(phase==='pending'))
        button.setAttribute('aria-label',text)
        button.setAttribute('title',text)
        button.textContent=text
      }
      labels.push(update)
      update('pending',pending)
    }
    const result=await submit()
    const done=undo?tr('Heropend'):hunk?tr('Blok goedgekeurd'):tr('Goedgekeurd')
    for(const update of labels)update('done',done)
    if(labels.length)await new Promise(resolve=>setTimeout(resolve,300))
    return result
  }finally{
    for(const restore of saved)restore()
  }
}
