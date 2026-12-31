import {randomUUID} from 'node:crypto'
import {collect,staleReview,testFile} from './git.mjs'
import {flat} from './analysis.mjs'
import {graph,walk} from './impact.mjs'
import {view} from './store.mjs'
import {auditRequest,readAudit} from './audit.mjs'
import {checkQuality,qualityTasks} from './quality.mjs'
import {compare,capture,nowSnapshot,operation,perform,preview,locked} from './timeline.mjs'

const verify=(ok,reason)=>{if(!ok)throw Error(reason)}
export const deskActions=['note','resolve','compare','preview','perform','assessment','second','quality','tasks']
export async function fresh(doc){
  const current=await collect(doc.root,doc.base,doc.pull)
  if(current.revision!==doc.revision||current.branch!==doc.branch)throw staleReview('De code is intussen gewijzigd. Controleer de nieuwe versie.')
}

export async function work({route,doc,b,storage,invoke,signal,load,expose,review,latest}){
  const state=storage.get(doc)
  review??=view(doc,state)
  if(route==='compare'){
    if(b.from==='now'||b.to==='now')await fresh(doc)
    const saved=id=>id==='now'?nowSnapshot(doc):id==='base'?{anchor:doc.anchor,files:[]}:storage.snapshot(doc,id)
    return preview(await compare(doc,saved(b.from),saved(b.to)))
  }
  const group=review.groups.find(g=>g.id===b.id)
  async function availableTasks(){
    const paths=group&&!group.blocked?group.paths:[]
    const related=paths.length?walk(await graph(doc),paths).rows.filter(r=>r.test).map(r=>r.path):[]
    return qualityTasks(doc.root,[...new Set([...paths.filter(testFile),...related])])
  }
  if(route==='tasks')return (await availableTasks()).map(t=>t.label)
  await fresh(doc)
  if(route==='note'||route==='resolve'){
    state.notes??=[]
    if(route==='note'){
      const h=flat(review).find(h=>h.id===b.hunk&&!h.omitted)
      verify(h&&['question','request'].includes(b.type)&&typeof b.text==='string'&&b.text.trim()&&b.text.length<=4000,'Kies een blok en schrijf een opmerking.')
      const offset=Number(b.offset)
      verify(Number.isInteger(offset)&&offset>=-1&&offset<h.lines.length,'Kies een regel uit dit blok.')
      const point=capture(storage,doc,'comment','Opmerking · '+h.path)
      const n={id:randomUUID(),text:b.text.trim(),path:h.path,hunk:h.id,type:b.type,offset,point,time:Date.now(),closed:false}
      if(offset>=0){
        const before=h.lines[offset][0]==='-'
        n.line=(before?h.oldStart:h.newStart)+h.lines.slice(0,offset).filter(l=>l[0]!== (before?'+':'-')&&l[0]!=='\\').length
        n.side=before?'voor':'na'
        if(!locked.test(h.lines[offset]))n.fragment=h.lines[offset].slice(0,300)
      }
      state.notes.unshift(n)
      delete state.approved[h.id]
    }else{
      const note=state.notes.find(n=>n.id===b.note)
      verify(note,'Opmerking niet gevonden.')
      note.closed=!note.closed
      if(!note.closed)for(const h of flat(doc))if(h.id===note.hunk||h.path===note.path&&!flat(doc).some(x=>x.id===note.hunk))delete state.approved[h.id]
    }
    storage.put(doc,state)
    return expose(doc)
  }
  if(route==='preview'||route==='perform'){
    const op=await operation(doc,storage,review,b)
    if(route==='preview'){
      const g=await graph(doc)
      const related=walk(g,op.paths).rows.filter(r=>!op.paths.includes(r.path)).map(r=>r.path)
      return {...preview(op),label:op.label,token:op.token,related,index:op.index}
    }
    verify(b.confirmed===true,'Bevestig de getoonde wijzigingen.')
    await fresh(doc)
    performGuard(signal)
    await perform(doc,storage,op,b.token)
    const result=await load(doc.root,doc.base)
    capture(storage,result,'applied',op.label)
    return expose(result)
  }
  if(route==='quality'){
    const task=(await availableTasks()).find(t=>t.label===b.task)
    verify(task&&b.confirmed===true,'Kies en bevestig een controle uit dit project.')
    const result=await checkQuality(doc,task,b.compare===true,signal)
    if(result.target&&group)result.ids=group.ids
    const now=await load(doc.root,doc.base)
    if(now.revision!==doc.revision)result.drift=true
    state.checks=[result,...(state.checks||[])].slice(0,12)
    storage.put(doc,state)
    if(result.drift)capture(storage,now,'observed','Werkmap gewijzigd tijdens controle')
    return expose(now)
  }
  verify(['codex','claude'].includes(b.provider),'Kies een reviewer.')
  const goal=String(b.goal??state.goal).trim().slice(0,6000)
  verify(route==='second'||goal,'Vul de oorspronkelijke opdracht in.')
  const request=auditRequest(review,route,goal,state.checks||[],b.language)
  const {answer}=await invoke(b.provider,doc.root,{analysis:true,edit:false,prompt:request.prompt},signal)
  performGuard(signal)
  const items=readAudit(answer,route,request)
  await fresh(doc)
  const current=await latest(doc)
  if(route==='assessment')current.goal=goal
  current[route]={revision:doc.revision,selection:review.scope?.token,provider:b.provider,goal,time:Date.now(),items,clipped:request.clipped,skipped:request.skipped}
  storage.put(doc,current)
  return expose(doc)
}
function performGuard(signal){verify(!signal.aborted,'Opdracht gestopt.')}
