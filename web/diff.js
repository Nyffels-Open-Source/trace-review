import {tr} from './i18n.js'
import {emphasize} from './review.js'

// Keep the two lines of each replacement together, even if they wrap to
// different heights. The same row model is used for both layouts.
export function changeRows(hunk){
  let old=hunk.oldStart,now=hunk.newStart
  const rows=[]
  let before=[],after=[],last
  const flush=()=>{
    for(let i=0;i<Math.max(before.length,after.length);i++)rows.push({left:before[i],right:after[i]})
    before=[];after=[]
  }
  for(const entry of hunk.lines){
    const type=entry[0],text=entry.slice(1)
    if(type==='\\'){
      if(last)last.noNewline=true
    }else if(type==='-'){
      before.push(last={n:old++,text})
    }else if(type==='+'){
      after.push(last={n:now++,text})
    }else{
      flush()
      rows.push(last={old:old++,now:now++,text})
    }
  }
  flush()
  return rows
}

// Each hunk includes Git's context. Insert just the gaps between hunks,
// using the baseline snapshot, without duplicating context or blank lines.
export function fileSections(base,hunks){
  const sections=[]
  let old=1,now=1
  const unchanged=end=>{
    if(end<old||end>base.length+1)throw Error(tr('De regelposities komen niet overeen met de Git-basis. Vernieuw de review.'))
    if(end===old)return
    sections.push({old,now,end})
    now+=end-old
    old=end
  }
  for(const h of hunks){
    if(h.hidden){
      unchanged(h.before?h.oldStart:base.length?h.oldStart+1:1)
      old+=h.before;now+=h.after
      sections.push({hidden:true})
      continue
    }
    if(h.lines.length){
      const hasOld=h.lines.some(l=>l[0]===' '||l[0]==='-')
      const hasNew=h.lines.some(l=>l[0]===' '||l[0]==='+')
      // jsdiff numbers a new file from 1, Git uses a 0-length range at 0.
      unchanged(hasOld?h.oldStart:base.length?h.oldStart+1:1)
      if(hasNew&&h.newStart!==now)throw Error(tr('De nieuwe regelposities zijn gewijzigd. Vernieuw de review.'))
      for(const line of h.lines){
        if(line[0]===' '||line[0]==='-'){
          if(base[old-1]!==line.slice(1))throw Error(tr('De inhoud komt niet overeen met de Git-basis. Vernieuw de review.'))
          old++
        }
        if(line[0]===' '||line[0]==='+')now++
      }
    }
    sections.push({hunk:h})
  }
  unchanged(base.length+1)
  return sections
}

export function codeRenderer(esc,split){
  const eol=`<i class="eol" title="${tr('Geen regeleinde aan het einde van het bestand')}">${tr('↵ ontbreekt')}</i>`
  const value=(cell,other)=>{
    const [before,mark,after]=emphasize(cell.text,other?.text)
    return esc(before)+(mark?'<mark>'+esc(mark)+'</mark>':'')+esc(after)+(cell.noNewline?eol:'')
  }
  let first=true
  const focus=()=>{const index=first?0:-1;first=false;return index}
  const cell=(cls,n,sign,text,side,line)=>`<div class="code-cell ${cls}"${side?' tabindex="'+focus()+'" title="'+tr('Vraag over deze regel')+'" data-line="'+side+':'+line+'"':''}><span>${n}</span><i>${sign}</i><code>${text}</code></div>`
  const pair=(left,right)=>'<div class="code-pair">'+left+right+'</div>'
  const blank='<div class="code-gap" aria-hidden="true"></div>'
  const context=(old,now,text,noNewline=false,interactive=false)=>{
    const content=esc(text)+(noNewline?eol:'')
    return split?pair(cell('',old,'',content,interactive&&'old',old),cell('',now,'',content,interactive&&'new',now)):cell('',old+'</span><span>'+now,'',content,interactive&&'new',now)
  }
  function changes(h,note=()=>''){
    first=true
    const parts=[]
    let pending=[]
    for(const row of changeRows(h)){
      if(row.text!==undefined){
        parts.push(pending.join(''),note(row.old,row.now),context(row.old,row.now,row.text,row.noNewline,true))
        pending=[]
        continue
      }
      const {left,right}=row
      const a=left?cell('removed',left.n+(split?'':'</span><span>'),'−',value(left,right),'old',left.n):blank
      const b=right?cell('added',(split?'':'</span><span>')+right.n,'+',value(right,left),'new',right.n):blank
      const before=left?note(left.n,null):'',after=right?note(null,right.n):''
      if(split){
        if(before||after)parts.push(pair('<div>'+before+'</div>','<div>'+after+'</div>'))
        parts.push(pair(a,b))
      }
      else{
        if(left)parts.push(before,a)
        if(right)pending.push(after,b)
      }
    }
    return parts.join('')+pending.join('')
  }
  return {context,changes,split}
}
