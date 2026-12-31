import {tr,groupTitle} from './i18n.js'
export const addedFile=file=>file.status==='A'||file.status==='?'
export const oneSided=file=>file.status==='D'||addedFile(file)
export const fileSuffix=file=>file.status==='D'?tr(' · Verwijderd'):addedFile(file)?' · '+tr('Toegevoegd'):''

export function fileLabel(file,esc,name=file.oldPath?file.oldPath+' → '+file.path:file.path){
  const text=esc(name)
  if(addedFile(file))return `<ins>${text}</ins><span class="sr-only">${fileSuffix(file)}</span>`
  return file.status==='D'?`<del>${text}</del><span class="sr-only">${tr(' (verwijderd)')}</span>`:text
}

export function filtered(groups,query='',onlyOpen=false){
  const needle=query.trim().toLocaleLowerCase('nl')
  return groups.flatMap((g,i)=>{
    if(onlyOpen&&g.done)return []
    return !needle||[groupTitle(g),g.summary,...g.paths].join(' ').toLocaleLowerCase('nl').includes(needle)?[i]:[]
  })
}

export function moveIndex(list,current,step=1){
  if(!list.length)return -1
  const i=list.indexOf(current)
  if(i>=0)return list[(i+step+list.length)%list.length]
  return step>0?list.find(n=>n>current)??list[0]:list.findLast(n=>n<current)??list.at(-1)
}

export function groupRefs(hits){
  const bySymbol=new Map()
  for(const hit of hits){
    if(hit.test)continue
    if(!bySymbol.has(hit.symbol))bySymbol.set(hit.symbol,[])
    bySymbol.get(hit.symbol).push(hit)
  }
  return [...bySymbol].map(([symbol,items])=>({symbol,items}))
}

export function draftId(doc,provider,group,scope){
  return JSON.stringify([doc.pull?.url||doc.root,doc.branch,doc.base,provider,doc.sessions[provider]||'',group?.id,scope?.id])
}

export function emphasize(line,other){
  if(!other||line.length>3000||other.length>3000)return [line,'','']
  let start=0,end=0,n=Math.min(line.length,other.length)
  while(start<n&&line[start]===other[start])start++
  while(end<n-start&&line.at(-1-end)===other.at(-1-end))end++
  if(start+end<4||start+end===line.length)return [line,'','']
  return [line.slice(0,start),line.slice(start,line.length-end),line.slice(line.length-end)]
}

// A provider assigns the first session id after the first reply.
export function bindDrafts(drafts,doc,reply,provider){
  if(doc.sessions[provider]||!reply.sessions[provider])return
  const filter=JSON.parse(draftId(doc,provider)).slice(0,5)
  for(const [key,text] of [...drafts]){
    const parts=JSON.parse(key)
    if(!filter.every((value,i)=>value===parts[i]))continue
    parts[4]=reply.sessions[provider]
    const destination=JSON.stringify(parts)
    if(drafts.has(destination))continue
    drafts.set(destination,text)
    drafts.delete(key)
  }
}

export function codeRange(scope){
  const count=scope.lines.filter(l=>l[0]!=='-'&&l[0]!=='\\').length
  const start=count?scope.newStart:scope.oldStart
  const length=count||scope.lines.filter(l=>l[0]==='-').length
  if(!length)return scope.path
  return scope.path+':'+start+(length>1?'–'+(start+length-1):'')+(count?'':tr(' (voorheen)'))
}

export function pickPreview(chunks,approved,symbol){
  const matches=symbol?chunks.filter(h=>h.member===symbol||h.symbols?.includes(symbol)):[]
  const pool=matches.length?matches:chunks
  return pool.find(h=>!approved.includes(h.id))||pool[0]
}

export function filterSessions(sessions,query,project=''){
  const words=query.toLocaleLowerCase('nl').trim().split(/\s+/)
  return sessions.filter(item=>{
    const description=[project,item.label,item.branch,item.cwd].join(' ').toLocaleLowerCase('nl')
    return words.every(word=>description.includes(word))
  })
}
