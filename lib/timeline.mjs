import {git,hash,sensitive,safePath,parseHunks,diffOpts} from './git.mjs'
import {readFile,mkdtemp,writeFile,rm,realpath} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,dirname,resolve} from 'node:path'
import {createTwoFilesPatch} from 'diff'

export const locked=/-----BEGIN [\w ]*PRIVATE KEY-----|(?:password|client[_-]?secret|api[_-]?key|access[_-]?token|connectionstring)\s*['"]?\s*[:=]\s*['"](?!(?:\$\{[\w.]+\}|\{\{[\w.]+\}\})['"])[^'"]{3,}/i
const unsafe=f=>f.omitted||f.oldPath||sensitive(f.path)||/[\0\r\n\t\\]|(^|\/)(?:\.\.?|\.git)(\/|$)/i.test(f.path)||
  f.hunks.some(h=>h.lines.some(line=>locked.test(line)))
const guard=(ok,message)=>{if(!ok)throw Error(message)}
const signature=f=>f?hash([f.status,f.oldOid,f.hunks.map(h=>h.id)]):''
const norm=text=>text==null?null:text.replace(/\r\n/g,'\n')
const snapshotFile=f=>unsafe(f)?{path:f.path,blocked:true,stamp:signature(f)}:{
  path:f.path,mode:f.mode,oldMode:f.oldMode,status:f.status,oldOid:f.oldOid,stamp:signature(f),
  hunks:f.hunks.map(({id,lines,oldStart})=>({id,lines,oldStart}))}
export function capture(storage,doc,kind,label,details={}){
  const prev=storage.timeline(doc)[0]
  if(kind==='observed'&&prev?.revision===doc.revision)return prev.id
  const files=doc.files.map(snapshotFile)
  const {backup,...info}=details
  const meta={time:Date.now(),kind,label:locked.test(label)?'Afgeschermde opdracht':label.slice(0,200),revision:doc.revision,anchor:doc.anchor,
    count:files.length,blocks:files.reduce((sum,f)=>sum+(f.hunks?.length||0),0),blocked:files.filter(f=>f.blocked).length,
    previous:prev?.id,...info}
  return storage.capture(doc,meta,{files,backup})
}
async function original(doc,f){
  if(!f||['A','?'].includes(f.status))return null
  const oid=f.oldOid
  guard(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid),'Ongeldige Git-basis.')
  const len=Number(await git(doc.root,['cat-file','-s',oid]))
  guard(len<=1024*1024,'De basis is groter dan 1 MiB.')
  const data=await git(doc.root,['cat-file','blob',oid],{encoding:'buffer'})
  guard(!data.includes(0)&&!data.toString('utf8').includes('\uFFFD'),'De basis is niet leesbaar als tekst.')
  return norm(data.toString('utf8'))
}

// Apply only the chosen hunks to the common base. Verify every context line
// at its exact old offset; never search for a similar passage elsewhere.
export function materialize(base,file,take=()=>true){
  if(!file)return base
  guard(!file.blocked,'Dit bestand kan niet worden hersteld.')
  const chosen=file.hunks.filter(h=>take(h.id))
  if(!chosen.length)return base
  if(file.status==='D')return null
  const result=base?base.split(/(?<=\n)/):[]
  for(const h of chosen.slice().reverse()){
    if(!h.lines.length)continue
    const before=[],after=[]
    for(let i=0;i<h.lines.length;i++){
      const raw=h.lines[i],op=raw[0]
      if(op==='\\')continue
      const line=raw.slice(1)+(h.lines[i+1]?.startsWith('\\')?'':'\n')
      if(op!=='-')after.push(line)
      if(op!=='+')before.push(line)
    }
    const offset=base===null?0:Math.max(0,h.oldStart-(before.length?1:0))
    guard(offset<=result.length&&before.every((s,i)=>s===result[offset+i]),'De regels stemmen niet overeen met de Git-basis.')
    if(after.length>50000)throw Error('Dit blok is te groot voor een veilige bewerking.')
    result.splice(offset,before.length,...after)
  }
  return result.join('')
}
function difference(path,before,after,mode='100644'){
  if(before===after)return
  return {path,before,after,mode:mode==='100755'?'100755':'100644'}
}
export async function compare(doc,from,to){
  guard(from.anchor===to.anchor,'Deze versies hebben een andere Git-basis. Kies twee momenten met dezelfde basis.')
  const left=new Map(from.files.map(f=>[f.path,f])),right=new Map(to.files.map(f=>[f.path,f]))
  const changes=[],skipped=[]
  for(const path of new Set([...left.keys(),...right.keys()])){
    const a=left.get(path),b=right.get(path)
    if(a?.stamp===b?.stamp)continue
    if(a?.blocked||b?.blocked||sensitive(path)){skipped.push(path);continue}
    const f=a||b
    try{
      const base=await original(doc,f)
      const delta=difference(path,materialize(base,a),materialize(base,b),f.mode||f.oldMode)
      if(delta)changes.push(delta)
      else skipped.push(path)
    }catch{skipped.push(path)}
  }
  return {changes,skipped}
}
export const nowSnapshot=doc=>({anchor:doc.anchor,files:doc.files.map(snapshotFile)})
export function preview({changes,skipped=[]}){
  let size=0
  return {skipped,files:changes.map(c=>{
    const diff=createTwoFilesPatch(c.path,c.path,c.before??'',c.after??'','','',{context:3})
    size+=diff.length
    guard(size<13000000,'De voorvertoning is te groot. Kies een kleiner onderdeel.')
    return {path:c.path,diff,status:c.before===null?'Nieuw':c.after===null?'Verwijderd':'Gewijzigd'}
  })}
}
function patchText(changes){
  return changes.map(({path,before,after,mode,oldMode})=>{
    const a=JSON.stringify('a/'+path),b=JSON.stringify('b/'+path)
    const head='diff --git '+a+' '+b+'\n'
    const meta=oldMode&&oldMode!==mode?'old mode '+oldMode+'\nnew mode '+mode+'\n':before===null?'new file mode '+mode+'\n':after===null?'deleted file mode '+mode+'\n':''
    const patch=createTwoFilesPatch(path,path,before??'',after??'','','',{context:3})
    const start=patch.indexOf('@@ ')
    return head+meta+(start<0?'':'--- '+(before===null?'/dev/null':a)+'\n+++ '+(after===null?'/dev/null':b)+'\n'+patch.slice(start))
  }).join('')
}
async function applyPatch(root,changes,index,execute){
  const dir=await mkdtemp(join(tmpdir(),'trace-patch-'))
  try{
    const file=join(dir,'selection.patch')
    await writeFile(file,patchText(changes),{flag:'wx'})
    const useLF=!index&&changes.every(c=>c.lf)
    const args=[...(useLF?['-c','core.autocrlf=input']:[]),'apply','--whitespace=nowarn',...(index?['--cached']:[])]
    await git(root,[...args,'--check',file])
    if(execute)await git(root,[...args,file])
  }finally{await rm(dir,{recursive:true,force:true})}
}
const invert=changes=>changes.map(c=>({...c,before:c.after,after:c.before,...(c.oldMode?{oldMode:c.mode,mode:c.oldMode}:{})}))
async function workText(doc,path){
  const entry=await safePath(doc.root,path)
  if(entry){
    guard(entry.size<=1048576,'Dit bestand is te groot.')
    return readFile(entry.file,'utf8')
  }
  const parent=dirname(resolve(doc.root,path))
  guard(await realpath(parent).catch(()=>null)===parent,'De doelmap is verplaatst of ontbreekt.')
  try{await readFile(resolve(doc.root,path));throw Error('Bestand niet veilig leesbaar.')}catch(e){if(e.code!=='ENOENT')throw e}
  return null
}
export async function operation(doc,storage,review,b){
  const stage=b.action==='stage',paths=[],skipped=[]
  let index=stage,changes=[],label
  guard(['stage','revert','undoTask','restore'].includes(b.action),'Onbekende bestandsactie.')
  if(b.action==='restore'){
    const saved=storage.snapshot(doc,b.snapshot)
    guard(saved.kind==='backup'&&saved.backup?.length,'Ongeldig herstelpunt.')
    index=saved.index
    changes=invert(saved.backup)
    label=index?'Staging herstellen':'Werkmap herstellen'
  }else if(b.action==='undoTask'){
    const after=storage.snapshot(doc,b.snapshot)
    guard(after.kind==='task'&&after.start&&after.anchor===doc.anchor,'Deze opdracht kan niet worden teruggedraaid op de huidige basis.')
    const delta=await compare(doc,storage.snapshot(doc,after.start),after)
    guard(!delta.skipped.length,'Deze opdracht bevat afgeschermde of niet-herstelbare bestanden.')
    changes=invert(delta.changes)
    label='Opdracht terugdraaien'
  }else{
    guard(['HEAD',':index'].includes(doc.base),'Kies HEAD of Index voor een Git-bewerking.')
    const group=review.groups.find(g=>g.id===b.id)
    const ids=new Set(stage?review.approved:b.hunk?[b.hunk]:group?.ids)
    guard(stage||group&&!group.blocked&&(!b.hunk||group.ids.includes(b.hunk)),'Kies een leesbaar onderdeel.')
    label=stage?'Goedgekeurde blokken stagen':b.hunk?'Blok terugdraaien':'Onderdeel terugdraaien'
    for(const f of doc.files){
      if(!f.hunks.some(h=>ids.has(h.id)))continue
      guard(!unsafe(f)&&!(f.status==='M'&&f.mode!==f.oldMode),'Gevoelige bestanden, hernoemingen en moduswijzigingen vragen handmatige controle.')
      const base=await original(doc,f),work=materialize(base,f)
      const selected=materialize(base,f,id=>stage?ids.has(id):!ids.has(id))
      const change=difference(f.path,stage?base:work,selected,f.status==='D'?f.oldMode:f.mode)
      if(change)changes.push(change)
      else skipped.push(f.path)
    }
  }
  guard(changes.length,'Geen toepasbare tekstwijzigingen voor deze selectie.')
  guard(changes.length<=300,'Kies een kleinere selectie van maximaal 300 bestanden.')
  const entries=(await git(doc.root,['ls-files','--stage','-z'])).split('\0').filter(Boolean)
  const staged=new Map(entries.map(line=>[line.slice(line.indexOf('\t')+1),line.slice(0,line.indexOf('\t')).split(' ')]))
  const ready=[]
  for(const c of changes){
    if(stage&&(locked.test(c.before||'')||locked.test(c.after||'')))caution([{path:c.path,reason:'secret'}],null)
    guard(!sensitive(c.path)&&!locked.test(c.before||'')&&!locked.test(c.after||''),'Dit bestand vereist handmatige controle.')
    guard(!/[\0\r\n\t\\]|(^|\/)(?:\.\.?|\.git)(\/|$)/i.test(c.path),'Ongeldig pad.')
    const entry=staged.get(c.path)
    if(entry)guard(entry[2]==='0'&&/^100(644|755)$/.test(entry[0]),'Onopgelost conflict of bijzonder bestand.')
    if(index){
      const inIndex=entry?await original(doc,{oldOid:entry[1],status:'M'}):null
      if(entry&&c.before!==null)guard(entry[0]===(c.oldMode||c.mode),'De bestandsmodus in de index is gewijzigd. Controleer dit bestand handmatig.')
      if(stage&&inIndex===c.after){skipped.push(c.path);continue}
      guard(inIndex===c.before,'De index bevat andere wijzigingen aan '+c.path+'. Kies Index als basis om die te behouden.')
    }else{
      if(b.action==='revert'&&doc.base==='HEAD'){
        const file=doc.files.find(f=>f.path===c.path)
        const clean=['?','A'].includes(file.status)?!entry:entry&&entry[1]===file.oldOid&&entry[0]===file.oldMode
        guard(clean,'Er staat al werk in de index voor '+c.path+'. Kies Index als basis om alleen de overige wijzigingen terug te draaien.')
      }
      const work=await workText(doc,c.path)
      guard(norm(work)===c.before,'Latere wijzigingen in '+c.path+' zouden verloren gaan. Controleer dit bestand handmatig.')
      if(work!==null)guard(!/\r(?!\n)/.test(work)&&!(work.includes('\r\n')&&/(?:^|[^\r])\n/.test(work)),'Dit bestand heeft afwijkende regeleinden. Controleer het handmatig.')
      if(work!==null)c.lf=!work.includes('\r\n')
    }
    ready.push(c);paths.push(c.path)
  }
  guard(ready.length,'Alle geselecteerde wijzigingen staan al in de index.')
  await applyPatch(doc.root,ready,index,false)
  return {label,index,changes:ready,skipped,paths,token:hash([doc.revision,b.action,index,ready,entries])}
}
export async function perform(doc,storage,op,token){
  guard(token&&op.token===token,'De voorvertoning is verlopen. Controleer de wijzigingen opnieuw.')
  const backup=capture(storage,doc,'backup',op.label,{index:op.index,backup:op.changes,paths:op.paths})
  await applyPatch(doc.root,op.changes,op.index,true)
  return backup
}

// Use old coordinates, since staging an earlier hunk shifts all later new coordinates.
export const stageKey=(path,h)=>hash([path,h.oldStart,h.lines])
function caution(files,token){
  throw Object.assign(Error('Controleer deze wijzigingen voor het stagen.'),{code:'STAGE_REVIEW',review:{files,token}})
}
const metadata=f=>!!f.oldPath||f.status==='M'&&f.mode!==f.oldMode
function reviewReason(f,selected){
  const details={path:f.path,from:f.oldPath,oldMode:f.oldMode,mode:f.mode}
  if(f.omitted||sensitive(f.path)||sensitive(f.oldPath||''))return {...details,reason:'protected'}
  if(f.hunks.some(h=>h.lines.some(line=>locked.test(line))))return {...details,reason:'secret'}
  if(metadata(f)){
    if(selected.length!==f.hunks.length)return {...details,reason:'partial'}
    return {...details,reason:f.oldPath?'rename':'mode'}
  }
}
export async function stageDecision(doc,storage,state,ids,undo,confirmation){
  guard(!doc.pull,'Pull requests zijn alleen-lezen in Trace.')
  const wanted=new Set(ids)
  const changes=[]
  const entries=(await git(doc.root,['ls-files','--stage','-z'])).split('\0').filter(Boolean)
  const index=new Map(entries.map(line=>[line.slice(line.indexOf('\t')+1),line.slice(0,line.indexOf('\t')).split(' ')]))
  guard(!entries.some(line=>/ [123]\t/.test(line)),'Los eerst de conflicten op.')
  const owned=state.staging??={}
  for(const [id,item] of Object.entries(owned))if(item.head!==doc.head)delete owned[id]
  const targets=doc.files.filter(f=>f.hunks.some(h=>wanted.has(h.id)&&(!undo||owned[h.id])))
  const warnings=targets.map(f=>reviewReason(f,f.hunks.filter(h=>wanted.has(h.id)))).filter(Boolean)
  if(!undo&&warnings.length){
    const confirmed=hash([doc.revision,entries,ids,warnings])
    const allowed=warnings.every(item=>['rename','mode'].includes(item.reason))
    if(!allowed||confirmation!==confirmed)caution(warnings,allowed?confirmed:null)
  }
  if(doc.base===':index'&&!warnings.length){
    if(undo)return
    const op=await operation(doc,storage,{approved:ids,groups:[]},{action:'stage'})
    await perform(doc,storage,op,op.token)
    // Index comparisons no longer contain these hunks once staged. Keep a
    // fingerprint per file only when there was no other staged content.
    for(const c of op.changes){
      const f=doc.files.find(f=>f.path===c.path)
      const prior=await git(doc.root,[...diffOpts,'--cached','--unified=3','--',c.path])
      const hunks=parseHunks(prior)
      const selected=f.hunks.filter(h=>wanted.has(h.id))
      for(const h of selected){
        const stamp=stageKey(f.path,h)
        if(hunks.some(part=>stageKey(f.path,part)===stamp))owned[h.id]={head:doc.head,path:f.path,stamp,start:h.oldStart}
        else if(['?','A','D'].includes(f.status)&&hunks.length===1&&hash(h.lines)===hash(hunks[0].lines))
          owned[h.id]={head:doc.head,path:f.path,stamp:hash([f.path,f.status==='D'?'D':'A',h.lines])}
      }
    }
    return
  }
  for(const f of targets){
    const selected=f.hunks.filter(h=>wanted.has(h.id)&&(!undo||owned[h.id]))
    if(!selected.length)continue
    const entry=index.get(f.path)
    if(metadata(f)){
      // Git normally detects a rename after the move is already in the index.
      // Keep that move intact and only stage the exact reviewed text / mode.
      const conflict=()=>caution([{path:f.path,reason:'index'}],null)
      if(!entry||f.oldPath&&index.has(f.oldPath)||!['100644','100755'].includes(f.mode)||
        ![f.mode,f.oldMode].includes(entry[0])||unsafe({...f,oldPath:undefined}))conflict()
      const before=await original(doc,{oldOid:entry[1],status:'M'})
      const base=await original(doc,f)
      let after=materialize(base,f),mode=f.mode
      if(undo){
        const prior=owned[selected[0].id]?.metadata
        guard(prior&&prior.count===selected.length&&hash([entry[0],before])===prior.result,'Heropen het volledige bestand om de staging te herstellen.')
        after=await original(doc,{oldOid:prior.oid,status:'M'})
        mode=prior.mode
        for(const h of selected)delete owned[h.id]
      }else{
        if(before!==base&&before!==after)conflict()
        if(before===after&&entry[0]===mode)continue
        const saved={count:selected.length,oid:entry[1],mode:entry[0],result:hash([mode,after])}
        for(const h of selected)owned[h.id]={head:doc.head,path:f.path,stamp:stageKey(f.path,h),metadata:saved}
      }
      if(locked.test(before)||locked.test(after))caution([{path:f.path,reason:'secret'}],null)
      changes.push({path:f.path,before,after,mode,oldMode:entry[0]})
      continue
    }
    guard(!unsafe(f),'Dit bestand vereist handmatige controle.')
    const mode=f.status==='D'?f.oldMode:f.mode||'100644'
    guard(!entry||entry[0]===mode,'De bestandsmodus in de index is gewijzigd.')
    const base=await original(doc,f)
    const before=entry?await original(doc,{oldOid:entry[1],status:'M'}):null
    const mismatch='De index bevat andere wijzigingen aan '+f.path+'. Kies Index als basis om die te behouden.'
    const cached=before===base?[]:parseHunks(await git(doc.root,[...diffOpts,'--cached','--unified=3','--',f.path]))
    const key=h=>stageKey(f.path,h)
    let after
    if(base===null||f.status==='D'){
      const work=materialize(base,f)
      if(before!==base&&before!==work){
        // A newly added file can be edited again while its first version is staged.
        const previous=hash([f.path,'A',cached.flatMap(h=>h.lines)])
        const prior=Object.keys(owned).find(id=>owned[id].path===f.path&&owned[id].stamp===previous)
        guard(base===null&&!undo&&prior,mismatch)
        delete owned[prior]
      }
      after=undo?base:work
      const h=selected[0]
      if(undo)delete owned[h.id]
      else if(before!==work)owned[h.id]={head:doc.head,path:f.path,stamp:hash([f.path,base===null?'A':'D',f.hunks.flatMap(h=>h.lines)])}
    }else{
      guard(before!==null&&materialize(base,{hunks:cached})===before,mismatch)
      const parts=new Map(cached.map(h=>[key(h),h]))
      for(const h of selected){
        const stamp=key(h)
        if(undo){
          guard(owned[h.id].stamp===stamp&&parts.has(stamp),mismatch)
          parts.delete(stamp)
          delete owned[h.id]
        }else if(!parts.has(stamp)){
          // A fresh approval may replace a superseded version staged by Trace.
          for(const [id,item] of Object.entries(owned)){
            if(item.path===f.path&&item.start===h.oldStart&&parts.has(item.stamp)){
              parts.delete(item.stamp)
              delete owned[id]
            }
          }
          parts.set(stamp,h)
          owned[h.id]={head:doc.head,path:f.path,stamp,start:h.oldStart}
        }
      }
      const hunks=[...parts.values()].sort((a,b)=>a.oldStart-b.oldStart)
      let end=-1
      for(const h of hunks){
        guard(h.oldStart>end,mismatch)
        end=h.oldStart+h.lines.filter(l=>l[0]===' '||l[0]==='-').length-1
      }
      after=materialize(base,{hunks})
    }
    if(locked.test(before||'')||locked.test(after||''))caution([{path:f.path,reason:'secret'}],null)
    if(before!==after)changes.push(difference(f.path,before,after,mode))
  }
  if(!changes.length)return
  guard(changes.length<=300,'Kies een kleinere selectie van maximaal 300 bestanden.')
  const token=hash(entries)
  guard(token===hash((await git(doc.root,['ls-files','--stage','-z'])).split('\0').filter(Boolean)),'De index is intussen gewijzigd.')
  await perform(doc,storage,{label:undo?'Staging herstellen':'Goedgekeurde blokken stagen',changes,index:true,paths:changes.map(c=>c.path),token},token)
}
