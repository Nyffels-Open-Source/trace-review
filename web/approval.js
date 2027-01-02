import {tr} from './i18n.js'

export function remainingReviewItems(groups,visible,skipped){
  return visible.filter(i=>!groups[i].done&&!groups[i].blocked&&!skipped.has(groups[i].id))
}

export function reviewOptions(review,esc,btn){
  const reasons={
    rename:tr('Dit bestand is hernoemd.'),
    mode:tr('De uitvoerbaarheidsrechten zijn gewijzigd.'),
    partial:tr('Keur het hele bestand goed om een hernoeming of gewijzigde rechten te stagen.'),
    secret:tr('Mogelijke geheime waarde in dit bestand. Controleer en stage het zelf buiten Trace.'),
    protected:tr('Dit bestand is afgeschermd.'),
    index:tr('De index bevat een andere versie. Controleer de staging buiten Trace.')
  }
  const details=review.files.map(item=>{
    const path=item.from?item.from+' → '+item.path:item.path
    const modes=item.oldMode&&item.mode&&item.oldMode!==item.mode?' · '+item.oldMode+' → '+item.mode:''
    return '<blockquote><b>'+esc(path+modes)+'</b><br>'+esc(reasons[item.reason])+'</blockquote>'
  }).join('')
  return details+'<p>'+tr('Je keuze geldt voor de hele selectie. Zonder stagen blijft de Git-index ongewijzigd.')+'</p><div class="choices">'+
    (review.token?btn('stageReviewed',tr('Toch goedkeuren en stagen'),'primary'):'')+
    btn('reviewOnly',tr('Goedkeuren zonder stagen'),'outline')+btn('next',tr('Overslaan'),'ghost')+'</div>'
}

// Keep the original controls intact so a rejected request can be retried
// without rebuilding the diff or losing its scroll position.
export async function withApprovalFeedback(review,hunk,undo,submit,file=false){
  const controls=review.querySelectorAll('[data-act="approve"],[data-act="approveFile"],[data-act="next"],[data-act^="hunk:"],[data-act^="acceptExplanation:"]')
  const saved=[]
  const labels=[]
  const pending=undo?tr('Heropenen…'):tr('Goedkeuren…')
  try{
    for(const button of controls){
      const action=button.dataset.act
      const selected=file?action==='approveFile':!hunk&&action==='approve'||action==='acceptExplanation:'+(hunk||'all')||action==='hunk:'+hunk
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
      if(action==='approve'||action==='approveFile')button.style.minWidth=button.offsetWidth+'px'
      const update=(phase,text)=>{
        button.dataset.approval=phase
        button.setAttribute('aria-busy',String(phase==='pending'))
        button.setAttribute('aria-label',text)
        button.setAttribute('title',text)
        button.textContent=button.classList?.contains('icon')?'':text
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
