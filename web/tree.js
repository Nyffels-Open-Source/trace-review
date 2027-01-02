import {tr,locale,groupTitle} from './i18n.js'
import {addedFile,fileLabel,fileSuffix} from './review.js'

const collators=new Map()
const folder=(name,path)=>({name,path,dirs:new Map(),files:[],count:0,done:0})
function order(a,b){
  const key=locale()
  if(!collators.has(key))collators.set(key,new Intl.Collator(key,{numeric:true,sensitivity:'base'}))
  return collators.get(key).compare(a.name,b.name)
}

function status(ids,approved,blocked,changed){
  const checked=ids.filter(id=>approved.has(id)).length
  if(blocked)return {state:'lock',label:tr('Extern controleren')}
  if(checked===ids.length)return {state:'ok',label:tr('Goedgekeurd')}
  if(checked)return {state:'partial',label:tr('{a} van {b} blokken',{a:checked,b:ids.length})}
  if(changed)return {state:'changed',label:tr('Opnieuw bekijken')}
  return {state:'open',label:tr('Open')}
}

// A file may span several review groups and a group may span several files.
// Approval always belongs to a hunk, regardless of which navigation is shown.
export function buildTree(doc,indices,onlyOpen=false,query=''){
  const root=folder('',''),groups=new Map(),approved=new Set(doc.approved),paths=new Map(),files=new Map()
  const matches=new Set(indices),needle=query.trim().toLocaleLowerCase('nl')
  doc.groups.forEach((g,i)=>g.ids.forEach(id=>groups.set(id,i)))
  doc.files.forEach((f,fileIndex)=>{
    const byGroup=new Map()
    for(const h of f.hunks){
      const index=groups.get(h.id)
      if(index===undefined)continue
      if(!byGroup.has(index))byGroup.set(index,[])
      byGroup.get(index).push(h.id)
    }
    const parts=[...byGroup].map(([index,ids])=>{
      const g=doc.groups[index]
      const part={index,ids,...status(ids,approved,g.blocked,g.changed&&!g.checked)}
      const note=g.notes?.find(n=>n.path===f.path&&(n.moved||ids.includes(n.hunk)))
      if(note)Object.assign(part,{state:'changed',note:true,label:note.moved?tr('Opnieuw bekijken'):note.type==='request'?tr('Aanpassing gevraagd'):tr('Open vraag')})
      return part
    })
    const entries=parts.filter(p=>matches.has(p.index)&&(!onlyOpen||p.state!=='ok'))
    if(!entries.length)return
    const relevant=entries.filter(p=>!needle||[f.path,groupTitle(doc.groups[p.index]),doc.groups[p.index].summary].join(' ').toLocaleLowerCase('nl').includes(needle))
    if(!relevant.length)return
    const pieces=f.path.split('/'),name=pieces.pop()
    const file={fileIndex,path:f.path,name,parts,entries:relevant,
      ...status(f.hunks.map(h=>h.id),approved,!!f.omitted||parts.some(p=>p.state==='lock'),parts.some(p=>p.state==='changed'))}
    const pending=parts.find(p=>p.note)
    if(pending)Object.assign(file,{state:'changed',label:pending.label})
    let dir=root
    for(const piece of pieces){
      const path=dir.path?dir.path+'/'+piece:piece
      if(!dir.dirs.has(piece))dir.dirs.set(piece,folder(piece,path))
      dir=dir.dirs.get(piece)
    }
    dir.files.push(file)
    files.set(fileIndex,file)
  })
  const sequence=new Set()
  function sort(dir){
    dir.dirs=[...dir.dirs.values()].sort(order)
    for(const child of dir.dirs){
      sort(child)
      dir.count+=child.count
      dir.done+=child.done
    }
    dir.files.sort(order)
    for(const file of dir.files){
      dir.count++
      if(file.state==='ok')dir.done++
      for(const entry of file.entries){
        sequence.add(entry.index)
        if(!paths.has(entry.index))paths.set(entry.index,[])
        paths.get(entry.index).push(file.path)
      }
    }
  }
  sort(root)
  return {root,paths,files,order:[...sequence]}
}

export function revealPath(collapsed,path){
  if(!path)return
  const parts=path.split('/')
  let key=''
  for(const piece of parts){
    key=key?key+'/'+piece:piece
    collapsed.delete(key)
  }
}

export function fileChoice(file,selected){
  return (file.entries.find(p=>p.index===selected)||file.entries.find(p=>p.state!=='ok'&&p.state!=='lock')||file.entries[0]).index
}

export function folderSelection(tree,doc,folder,onlyOpen){
  const approved=new Set(doc.approved),ids=[],paths=[]
  let skipped=0
  for(const file of tree.files.values()){
    if(folder&&!file.path.startsWith(folder+'/'))continue
    const start=ids.length
    for(const entry of file.entries){
      for(const id of entry.ids){
        if(onlyOpen&&approved.has(id))continue
        if(entry.state==='lock'||doc.files[file.fileIndex].omitted)skipped++
        else ids.push(id)
      }
    }
    if(ids.length>start)paths.push(file.path)
  }
  return {folder,ids:ids.sort(),paths,skipped,visual:doc.folderVisuals?.find(v=>v.folder===folder)}
}

export function renderTree(tree,{doc,selected,activeFolder,path,collapsed,icon,esc,searching}){
  const mark=part=>{
    const glyph={lock:'lock-keyhole',ok:'check',partial:'minus',changed:'rotate-cw'}[part.state]
    return `<span class="status ${part.state}" aria-hidden="true">${glyph?icon(glyph):''}</span>`
  }
  const compactName=text=>{
    if(text.length<=18)return esc(text)
    return '<span class="file-stem">'+esc(text.slice(0,-12))+'</span><span class="file-end">'+esc(text.slice(-12))+'</span>'
  }
  const lines=[]
  function visual(dir){
    const title=esc(tr('Visuals')+' · '+tr('Diagram')+' · /'+dir.path)
    return `<button type="button" class="icon dir-visual${activeFolder===dir.path?' active':''}" aria-current="${activeFolder===dir.path}" data-act="dirVisual:${esc(encodeURIComponent(dir.path))}" title="${title}" aria-label="${title}">${icon('workflow')}</button>`
  }
  function visit(dir,depth){
    const indent=`style="--level:${Math.min(depth,8)}"`
    for(const child of dir.dirs){
      const open=searching||!collapsed.has(child.path)
      lines.push(`<div class="dir-row"><button type="button" class="tree-dir" ${indent} aria-expanded="${open}" data-act="folder:${esc(encodeURIComponent(child.path))}" title="${esc(child.path)}">
        ${icon(open?'chevron-down':'chevron-right')}${icon(open?'folder-open':'folder')}<b>${esc(child.name)}</b><small aria-label="${child.done}${tr(' van ')}${child.count} ${tr('bestanden goedgekeurd')}">${child.done}/${child.count}</small></button>${visual(child)}</div>`)
      if(open)visit(child,depth+1)
    }
    for(const file of dir.files){
      const active=path===file.path&&file.entries.some(p=>p.index===selected)
      const multi=file.parts.length>1,open=searching||!collapsed.has(file.path)
      const source=doc.files[file.fileIndex]
      const tip=esc(file.path+fileSuffix(source)+' · '+file.label)
      lines.push(`<div class="tree-file ${active?'active':''}" ${indent}>
        ${multi?`<button type="button" data-act="folder:${esc(encodeURIComponent(file.path))}" class="branch-toggle" aria-label="${tr('Onderdelen van')} ${esc(file.name)}" aria-expanded="${open}">${icon(open?'chevron-down':'chevron-right')}</button>`:'<span class="branch-gap"></span>'}
        <button type="button" data-act="file:${file.fileIndex}" class="tree-pick" aria-current="${active}" title="${tip}">
          ${icon(addedFile(source)?'file-plus':'file-code-2')}<span><b>${fileLabel(source,compactName,file.name)}</b><small>${esc(file.label)}</small></span>${mark(file)}
        </button></div>`)
      if(multi&&open)for(const p of file.entries){
        const g=doc.groups[p.index],here=active&&p.index===selected
        lines.push(`<button type="button" class="tree-part ${here?'active':''}" ${indent} data-act="part:${file.fileIndex}/${p.index}" aria-current="${here}" title="${esc(groupTitle(g)+' · '+p.label)}">
          ${icon('corner-down-right')}<b>${esc(groupTitle(g))}</b>${mark(p)}<span class="sr-only">${esc(p.label)}</span></button>`)
      }
    }
  }
  if(tree.root.count)lines.push(`<button type="button" class="tree-dir tree-root${activeFolder===''?' active':''}" aria-current="${activeFolder===''}" style="--level:0" data-act="dirVisual:">
    ${icon('folder-open')}<b>/</b><small>${tr('Visuals')} · ${tr('Diagram')}</small>${icon('workflow')}</button>`)
  visit(tree.root,0)
  return lines.join('')
}
