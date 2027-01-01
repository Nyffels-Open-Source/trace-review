import {launcher} from './lib/launcher.mjs'
import {setTimeout as delay} from 'node:timers/promises'
import {mkdir,readFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createInterface} from 'node:readline'
import {collect,baseLines,staleReview,safePath} from './lib/git.mjs'
import {changeMonitor} from './lib/changes.mjs'
import {pullSources,fetchPull,parsePull} from './lib/pulls.mjs'
import {openPull} from './lib/pull-snapshot.mjs'
import {createSelection} from './lib/selection.mjs'
import {overlapping} from './lib/attribution.mjs'
import {flat,annotate} from './lib/analysis.mjs'
import {dependencyReceipt,reviewChanges,inspectImpact,orderGroups,layer} from './lib/impact.mjs'
import {commitView,commitAction} from './lib/commits.mjs'
import {synchronize,fetchRemote,restoreStash} from './lib/sync.mjs'
import {capture,stageDecision} from './lib/timeline.mjs'
import {screenshotPlan} from './lib/screenshots.mjs'
import {overview,history,readConflict,change} from './lib/branches.mjs'
import {deskActions,fresh,work} from './lib/desk.mjs'
import {store,approve,view,projectKey} from './lib/store.mjs'
import {sameDir,sessionId} from './lib/sessions.mjs'
import {localProjects,sessionProjects} from './lib/projects.mjs'
import {folderGroup,explanationPrompt,readExplanation,readVisual} from './lib/explain.mjs'
import {agent,available,promptFor,linePrompt,planPrompt,readPlan,claudeLogin} from './lib/agents.mjs'

const gitRoutes=['gitView','gitLog','gitConflict','gitPreview','gitApply','commitView','commitSuggest','commitApply','gitSync','gitFetch']
function ensure(condition,reason){if(!condition)throw Error(reason)}

function taskDetails(before,after,start,provider,edit,interrupted=false){
  const left=flat(before),right=flat(after)
  const old=new Set(left.map(h=>h.id)),next=new Set(right.map(h=>h.id))
  const added=right.filter(h=>!old.has(h.id)),removed=left.filter(h=>!next.has(h.id))
  return {start,provider,edit,interrupted,ids:added.map(h=>h.id),removed:removed.length,
    mixed:before.anchor===after.anchor?overlapping(before,after).filter(id=>!old.has(id)):added.map(h=>h.id),
    paths:[...new Set([...added,...removed].map(h=>h.path))]}
}

export async function start({dbPath,invoke=agent,login=claudeLogin,pulls={}}={}){
  const data=process.env.TRACE_DATA||join(process.env.LOCALAPPDATA||join(homedir(),'.local','share'),'TraceReview')
  if(!dbPath)await mkdir(data,{recursive:true})
  const database=store(dbPath||join(data,'reviews.sqlite'))
  const projects=launcher(database,invoke)
  const tabs=new Map(),changes=changeMonitor()
  const busy=()=>[...tabs.values()].some(t=>t.busy())
  return {
    async api(route,b={},onDelta){
      const id=b.tabId??''
      ensure(id===''||typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id),'Ongeldig tabblad.')
      if(route==='closeTab'){
        ensure(id&&!tabs.get(id)?.busy(),'Wacht tot de opdracht in dit tabblad klaar is.')
        tabs.get(id)?.close()
        tabs.delete(id)
        database.forgetTab(id)
        return {ok:true}
      }
      if(!tabs.has(id))tabs.set(id,review(database.forTab(id),invoke,login,changes,busy,id?1:5,{data,...pulls},projects))
      return tabs.get(id).api(route,b,onDelta)
    },
    close(){
      for(const tab of tabs.values())tab.close()
      tabs.clear()
      changes.close()
      database.close()
      return projects.close()
    }
  }
}

function review(storage,invoke,login,changes,anyBusy,cacheLimit,pulls,projects){
  const selection=createSelection(storage,invoke,invoke===agent)
  const steering=new Map(),jobs=new Map(),cache=new Map(),choices=new Map(),seen=new Map()
  let authenticating,closing=false
  const mainRoot=process.argv.find(s=>s.startsWith('--repo='))?.slice(7)
  const read=async(root,base,pull)=>{
    const doc=await annotate(await collect(root,base,pull))
    doc.rechecks=await reviewChanges(doc,storage.get(doc))
    return doc
  }
  function expose(doc){
    const key=projectKey({root:doc.root,branch:doc.branch,base:doc.base})
    cache.set(key,doc)
    seen.set(key,storage.version(doc))
    if(cache.size>cacheLimit){
      const first=cache.keys().next().value
      cache.delete(first);seen.delete(first)
    }
    const data=view(doc,storage.get(doc))
    for(const g of data.groups)g.layer=[...new Set(g.paths.map(layer))].join(' · ')
    return {...data,timeline:storage.timeline(doc),order:orderGroups(data.groups)}
  }
  async function api(route,b,onDelta,background){
    if(route==='steer'){
      const active=steering.get(b.root)
      ensure(active&&active.id===b.chatId&&b.provider==='codex','Deze opdracht is afgelopen. Verstuur je bericht als vervolgvraag.')
      const text=String(b.question||'').trim()
      ensure(text&&text.length<=8000,'Schrijf een vraag van maximaal 8000 tekens.')
      const steer=await active.ready.promise
      ensure(steer&&active===steering.get(b.root),'Deze opdracht is afgelopen. Verstuur je bericht als vervolgvraag.')
      await steer(promptFor([],text,active.edit,active.language))
      active.extra.push(text)
      return {ok:true}
    }
    if(route==='init')return {recent:storage.recent(),available,mainRoot}
    if(route==='cancelClaudeLogin'){
      authenticating?.abort()
      return {ok:true}
    }
    if(route==='claudeLogin'){
      ensure(b.provider==='claude'&&b.confirmed===true,'Kies Opnieuw inloggen bij Claude Code.')
      ensure(!anyBusy()&&storage.claim('login|claude'),'Er loopt al een opdracht of aanmelding. Wacht tot die klaar is.')
      authenticating=new AbortController()
      try{
        const signal=AbortSignal.any([authenticating.signal,AbortSignal.timeout(5*60*1000)])
        await login(signal,b.terminal===true)
        ensure(!signal.aborted,'Aanmelding geannuleerd.')
        return {signedIn:true}
      }finally{
        authenticating=undefined
        if(!closing)storage.release('login|claude')
      }
    }
    if(route==='forget'){storage.forget(b.path);return storage.recent()}
    if(route==='pullSources')return pullSources(b.root)
    if(route==='pullList'){
      const ref=parsePull(b.url)
      if(ref.number)return {url:ref.url}
      return (pulls.metadata||fetchPull)(ref.url,{list:true,page:b.page||1,signal:AbortSignal.timeout(70000)})
    }
    if(route==='open'){
      let d
      if(typeof b.root==='string'&&/^https:\/\//i.test(b.root)){
        ensure(!jobs.has('pull'),'Er wordt al een pull request geopend.')
        const controller=new AbortController()
        jobs.set('pull',controller)
        try{
          const result=await openPull(pulls.data,b.root,{...pulls,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(300000)])})
          d=await read(result.root,result.pr.base,result.pr)
        }finally{jobs.delete('pull')}
      }else d=await read(b.root,b.base||'HEAD')
      capture(storage,d,'observed',storage.timeline(d).length?'Werkmap gewijzigd · bron onbekend':'Begin van de review')
      if(!d.pull)storage.remember(d.root,d.base)
      return expose(d)
    }
    if(route==='stopPull'){jobs.get('pull')?.abort();return {ok:true}}
    ensure([...deskActions,...gitRoutes,'project','chatImage','screenshotPlan','selection','check','stop','impact','fileBase','sessions','conversation','openSession','toggle','link','approve','chat','plan','explain'].includes(route),'Onbekende actie.')
    if(route==='stop'&&b.taskId!==undefined){
      jobs.get('analysis:'+b.taskId)?.abort()
      return {ok:true}
    }
    const key=projectKey(b),doc=cache.get(key)
    if(!doc||doc.revision!==b.revision){
      if(route==='check')return {stale:true}
      throw staleReview('Deze review is verouderd. Klik op Vernieuwen.')
    }
    const {root,base}=doc
    if(route==='project')return projects.request(doc,b)
    if(route==='chatImage'){
      const path=typeof b.path==='string'?b.path.replaceAll('\\','/'):''
      const error='Afbeelding niet beschikbaar in deze werkmap.'
      ensure(!doc.pull&&path.length<=2048&&!path.startsWith('//')&&!/(^|\/)\.|[\x00-\x1f]/.test(path)&&/\.(png|jpe?g|webp)$/i.test(path),error)
      const image=await safePath(root,path)
      ensure(image&&image.size<=3000000,error)
      const data=await readFile(image.file)
      const type=data.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'png':
        data[0]===255&&data[1]===216&&data[2]===255?'jpeg':
        data.toString('ascii',0,4)==='RIFF'&&data.toString('ascii',8,12)==='WEBP'?'webp':''
      ensure(type,error)
      return {src:'data:image/'+type+';base64,'+data.toString('base64')}
    }
    const load=(path,ref)=>read(path,ref,doc.pull)
    if(doc.pull){
      ensure(!['preview','perform','quality','tasks','screenshotPlan'].includes(route)&&!(route==='chat'&&b.edit),'Pull requests zijn alleen-lezen in Trace.')
      if(route==='check')return {stale:seen.get(key)!==storage.version(doc)}
    }
    if(gitRoutes.includes(route)){
      ensure(!doc.pull,'Pull requests zijn alleen-lezen in Trace.')
      if(route==='gitLog')return history(doc,b)
      if(route==='gitView')return {...await overview(doc),recovery:storage.pendingStash(root)}
      await fresh(doc)
      if(route==='gitFetch')return fetchRemote(doc)
      if(route==='gitSync')return synchronize(doc,b,storage)
      if(route==='commitView')return commitView(doc,storage.get(doc))
      if(route==='commitApply'){
        ensure(b.confirmed===true,'Bevestig de Git-actie.')
        const state=storage.get(doc)
        const result=await commitAction(doc,state,b)
        // Unchecked files are still staged against the same base blobs.
        for(const [id,item] of Object.entries(state.staging||{})){
          if(b.paths.includes(item.path))delete state.staging[id]
          else if(item.head===doc.head)item.head=result.head
        }
        storage.put(doc,state)
        if(b.push===true){
          try{
            const next=await overview(doc)
            ensure(next.head===result.head&&doc.branch===next.branch,'Controleer de nieuwe commit.')
            result.sync=await synchronize(doc,{confirmed:true,token:next.token},storage)
          }catch(e){result.sync={error:e.message}}
        }
        return result
      }
      if(route==='commitSuggest')return commitAction(doc,storage.get(doc),{...b,confirmed:false},invoke,AbortSignal.timeout(60000))
      if(route==='gitConflict'){
        const controller=new AbortController()
        ensure(!jobs.has(root),'Er loopt al een opdracht voor dit project.')
        jobs.set(root,controller)
        try{return await readConflict(doc,b,invoke,AbortSignal.any([controller.signal,AbortSignal.timeout(240000)]))}
        finally{jobs.delete(root)}
      }
      ensure(route==='gitPreview'?!b.confirmed:b.confirmed===true,'Bevestig de Git-actie.')
      ensure(b.action!=='commit','Gebruik het commitoverzicht.')
      if(b.action==='push'&&route==='gitApply'){
        const preview=await change(doc,{...b,confirmed:false})
        ensure(preview.proof===b.proof,'Controleer eerst het voorbeeld.')
        return synchronize(doc,{token:b.token,confirmed:true},storage)
      }
      const pending=storage.pendingStash(root)
      if(b.action==='restoreStash'){
        ensure(pending&&pending.oid===b.oid,'Controleer de stash opnieuw.')
        const state=await overview(doc)
        ensure(state.token===b.token&&!state.operation&&!state.dirty&&pending.branch===state.branch,'Kies de oorspronkelijke, schone werkmap.')
        if(route==='gitPreview')return {args:['stash','apply','--index',pending.oid],proof:pending.oid}
        ensure(b.proof===pending.oid,'Controleer de stash opnieuw.')
        await restoreStash(doc,pending,storage)
        return {}
      }
      const result=await change(doc,b)
      if(route==='gitApply'&&pending&&!result.error&&['continue','abort'].includes(b.action)){
        const after=await overview(doc)
        if(!after.operation&&!after.dirty&&after.branch===pending.branch){
          try{await restoreStash(doc,pending,storage)}catch(e){result.error=e.message}
        }
      }
      return result
    }
    if(route==='selection')return expose(doc)
    if(route==='check'){
      changes.follow(doc.root)
      return {stale:seen.get(key)!==storage.version(doc)||await changes.stale(doc,b.background===true)||await selection.changed(doc,b)}
    }
    if(route==='stop'){
      const job=jobs.get(root)||jobs.get('analysis:'+root)
      job?.abort()
      return {ok:true}
    }
    if(deskActions.includes(route)){
      if(background){
        const review=await selection.select(doc,b,true)
        return work({route,doc,b,storage,invoke,load,expose,review,...background})
      }
      ensure(!jobs.has(root),'Er loopt al een opdracht voor dit project.')
      const controller=new AbortController()
      jobs.set(root,controller)
      try{
        const review=await selection.select(doc,b,true)
        return await work({route,doc,b,storage,invoke,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12*60*1000)]),load,expose,review})
      }finally{jobs.delete(root)}
    }
    if(route==='conversation'||route==='openSession'){
      const {provider,session,cursor,version}=b
      const state=storage.get(doc)
      ensure(['codex','claude'].includes(provider)&&sessionId.test(session)&&state.sessions[provider]===session,'Kies de gekoppelde sessie opnieuw.')
      ensure(cursor==null||typeof cursor==='string'&&cursor.length<4096,'Ongeldige positie in het gesprek.')
      const open=route==='openSession',lock=provider+'|'+session
      if(open)ensure(!storage.busy(lock),'Deze sessie is nog bezig.')
      const result=await invoke(provider,root,{session,sessionDir:state.sessionDirs?.[provider],history:!open,open,cursor,version},AbortSignal.timeout(45000))
      ensure(storage.get(doc).sessions[provider]===session,'De gekoppelde sessie is veranderd.')
      return open?result:{...result,busy:result.busy||storage.busy(lock),session}
    }
    const review=['sessions','link'].includes(route)?doc:await selection.select(doc,b,true)
    const chunks=flat(review)
    const folder=(route==='screenshotPlan'||route==='explain'&&b.visual===true)&&b.folder!==undefined
    const group=folder?folderGroup(review,chunks,b):review.groups?.find(g=>g.id===b.id)
    const selectedIds=new Set(group?.ids)
    const chosen=chunks.filter(h=>selectedIds.has(h.id))
    if(route==='screenshotPlan'){
      ensure(group&&!group.blocked,'Kies een onderdeel.')
      const paths=[...new Set(chosen.filter(h=>!h.omitted).map(h=>h.path))]
      const plan=await screenshotPlan(doc,paths)
      await fresh(doc)
      return plan
    }
    if(route==='fileBase'){
      ensure(chosen.some(h=>h.id===b.hunk&&!h.omitted),'Blok buiten de selectie.')
      return baseLines(doc,b.hunk)
    }
    if(route==='impact'){
      ensure(group,'Kies een onderdeel.')
      return inspectImpact(doc,chosen.filter(h=>!h.omitted))
    }
    if(route==='sessions'||route==='link')ensure(['codex','claude'].includes(b.provider),'Kies een agent.')
    const listKey=key+'|'+b.provider
    if(route==='sessions'){
      const list=await invoke(b.provider,root,{list:true},AbortSignal.timeout(45000))
      const groups=sessionProjects(root,list,localProjects(),b.provider)
      choices.set(listKey,new Map(groups.flatMap(g=>g.sessions.map(item=>[item.id,item]))))
      if(choices.size>12)choices.delete(choices.keys().next().value)
      return groups
    }
    ensure(background||!jobs.has(root),'Er loopt al een opdracht voor dit project.')
    if(route==='link'){
      const item=choices.get(listKey)?.get(b.session)
      ensure(b.session===''||sessionId.test(b.session)&&item,'Kies een beschikbare sessie uit de lijst.')
      ensure(b.allowBusy===true||!item?.busy,'Deze sessie is nog bezig. Vernieuw zodra de agent klaar is.')
      ensure(!item?.external||b.confirmExternal===true,'Bevestig eerst dat je dit gesprek uit een ander project wilt koppelen.')
      if(item){
        // A conversation can be archived while the picker is open. Only ask
        // for its current metadata, without resuming it or sending a turn.
        const rows=await invoke(b.provider,root,{list:true,session:item.id},AbortSignal.timeout(45000))
        const live=sessionProjects(root,rows,localProjects(),b.provider).flatMap(g=>g.sessions).find(row=>row.id===item.id)
        if(!live||!sameDir(live.cwd||root,item.cwd)||choices.get(listKey)?.get(b.session)!==item){
          if(choices.get(listKey)?.get(b.session)===item)choices.get(listKey).delete(b.session)
          throw Object.assign(Error('Dit gesprek is gearchiveerd, verplaatst of niet meer beschikbaar. Kies een ander gesprek.'),{code:'SESSION_UNAVAILABLE'})
        }
        ensure(b.allowBusy===true||!live.busy,'Deze sessie is nog bezig. Vernieuw zodra de agent klaar is.')
        selection.remember(doc,b.provider,rows.find(r=>r.id===item.id))
        ensure(cache.get(key)===doc&&!jobs.has(root),'De review is veranderd. Kies opnieuw een sessie.')
      }
      const state=storage.get(doc)
      state.sessions[b.provider]=item?.id||''
      state.sessionDirs??={}
      state.sessionDirs[b.provider]=item?.cwd||''
      state.sessionLabels??={}
      state.sessionLabels[b.provider]=item?.label||''
      storage.put(doc,state)
      return expose(doc)
    }
    const state=storage.get(doc)
    if(route==='toggle'){
      state.ai=!!b.ai;storage.put(doc,state);return expose(doc)
    }
    ensure(['approve','chat','plan','explain'].includes(route),'Onbekende actie.')
    let lock
    if(route==='chat'){
      ensure(['codex','claude'].includes(b.provider),'Kies een agent.')
      const session=state.sessions[b.provider]||''
      if(b.session!==undefined)ensure(b.session===session,'De gekoppelde sessie is veranderd. Vernieuw de review.')
      if(session){
        lock=b.provider+'|'+session
        ensure(storage.claim(lock),'Deze sessie is nog bezig. Wacht tot de agent klaar is.')
      }
    }
    const controller=new AbortController()
    if(!background)jobs.set(root,controller)
    const signal=background?.signal||AbortSignal.any([controller.signal,AbortSignal.timeout(12*60*1000)])
    try{
      const latest=await collect(root,base,doc.pull)
      if(latest.revision!==doc.revision)throw staleReview('De code is intussen gewijzigd. Vernieuw eerst je review.')
      if(route==='approve'){
        ensure(group,'Kies een onderdeel.')
        const file=b.approvalFile===undefined?null:review.files.find(f=>f.path===b.approvalFile)
        if(b.approvalFile!==undefined){
          ensure(file&&!file.omitted&&!file.layout&&group.paths.includes(file.path)&&!b.undo&&!b.hunk,'Blok buiten de selectie.')
        }
        const targets=file?chunks.filter(h=>h.path===file.path):chosen
        const ids=file?targets.filter(h=>!review.approved.includes(h.id)).map(h=>h.id):b.hunk?[b.hunk]:group.ids
        if(file){
          const visible=new Set(b.visibleIds)
          ensure(ids.length&&Array.isArray(b.visibleIds)&&ids.length===visible.size&&ids.every(id=>visible.has(id)),'Alleen zichtbare blokken kunnen worden goedgekeurd.')
        }else ensure(ids.every(id=>group.ids.includes(id)),'Blok buiten de selectie.')
        if(b.reviewMode)ensure(Array.isArray(b.visibleIds)&&ids.every(id=>b.visibleIds.includes(id)),'Alleen zichtbare blokken kunnen worden goedgekeurd.')
        const receipts=new Map()
        if(!b.undo){
          const notes=file?review.notes.filter(n=>!n.closed&&n.path===file.path):group.notes
          ensure(!notes.some(n=>n.moved||ids.includes(n.hunk)),'Los de open opmerkingen bij deze selectie eerst op.')
          for(const h of targets)if(ids.includes(h.id)&&!receipts.has(h.path))receipts.set(h.path,await dependencyReceipt(doc,h.path))
          await fresh(doc)
        }
        if(b.reviewToken&&await selection.changed(doc,b))await selection.select(doc,b,true)
        const stage=b.stage===true&&!doc.pull
        if(stage){
          const local=doc.base===':index'||doc.base==='HEAD'||doc.anchor===doc.head?doc:await collect(root,'HEAD')
          const selected=ids.filter(id=>b.undo||!review.approved.includes(id))
          if(selected.length)await stageDecision(local,storage,state,selected,b.undo,b.stageConfirmation)
        }
        approve(doc,state,ids,b.undo)
        const byId=new Map(targets.map(h=>[h.id,h]))
        for(const id of ids){
          if(!b.undo)state.approved[id].receipt={...receipts.get(state.approved[id].path),local:byId.get(id).local.map(r=>[r.name,r.stamp])}
          delete doc.rechecks[id]
        }
        storage.put(doc,state)
        if(!b.undo)capture(storage,doc,'approved','Goedgekeurd · '+(file?.path||group.title),{ids})
        if(stage&&(base===':index'||doc.files.some(f=>['?','A'].includes(f.status)&&f.hunks.some(h=>ids.includes(h.id)))))return expose(await load(root,base))
        return expose(doc)
      }
      ensure(['codex','claude'].includes(b.provider),'Kies een agent.')
      if(route==='plan'){
        const safe=chunks.filter(h=>!h.omitted)
        ensure(safe.length,'Geen leesbare wijzigingen.')
        const batches=[];let size=0
        for(const h of safe){
          const cost=JSON.stringify(h.lines.join('\n').slice(0,5500)).length+h.header.length+h.path.length+100
          if(!batches.length||size+cost>92000){batches.push([]);size=0}
          batches.at(-1).push(h);size+=cost
        }
        ensure(batches.length<=4,'Te veel wijzigingen voor één AI-analyse. Kies een kleinere vergelijking.')
        const plan=[]
        const goal=String(b.goal||'').slice(0,1800)
        for(const batch of batches){
          const {answer}=await invoke(b.provider,root,{analysis:true,edit:false,prompt:planPrompt(batch,goal,b.language)},signal)
          plan.push(...readPlan(answer,batch))
        }
        const now=await load(root,base)
        if(now.revision!==doc.revision)throw staleReview('De code wijzigde tijdens de analyse. Vernieuw de review.')
        const latest=await background.latest(doc)
        if(review.scope.mode!=='all'){
          const visible=new Set(chunks.map(h=>h.id))
          for(const old of latest.plan){
            const ids=old.ids.filter(id=>!visible.has(id))
            if(ids.length)plan.push({...old,ids})
          }
        }
        Object.assign(latest,{goal,plan,ai:true})
        storage.put(doc,latest)
        return expose(now)
      }
      const standalone=route==='chat'&&b.withoutDiff===true&&!b.hunk&&!!state.sessions[b.provider]
      ensure(standalone||group&&!group.blocked,'Geen leesbaar onderdeel geselecteerd.')
      if(route==='explain'){
        const visual=b.visual===true
        ensure(!visual||b.hunk===undefined,'Kies een leesbaar blok uit dit onderdeel.')
        const parts=b.hunk===undefined?chosen:chosen.filter(h=>h.id===b.hunk)
        ensure(parts.length&&parts.every(h=>!h.omitted),'Kies een leesbaar blok uit dit onderdeel.')
        if(b.line){
          const q=String(b.question||'').trim()
          ensure(q&&q.length<=8000&&b.hunk&&parts.length===1&&!visual,'Kies een regel en schrijf een vraag.')
          const {answer}=await invoke(b.provider,root,{analysis:true,edit:false,prompt:linePrompt(parts[0],b.line,q,b.language)},signal)
          await fresh(doc)
          ensure(!signal.aborted,'Uitleg gestopt.')
          return {answer:answer.slice(0,30000)}
        }
        const context=await inspectImpact(doc,parts).catch(()=>null)
        ensure(!signal.aborted,'Uitleg gestopt.')
        const result=await invoke(b.provider,root,{analysis:true,edit:false,
          prompt:explanationPrompt(parts,context,b.hunk!==undefined,new Set(doc.files.map(f=>f.path)),b.language,visual,folder)},signal)
        ensure(!signal.aborted,'Uitleg gestopt.')
        const explanation=visual?readVisual(result.answer):readExplanation(result.answer,b.hunk===undefined?undefined:parts[0])
        await fresh(doc)
        ensure(!signal.aborted,'Uitleg gestopt.')
        if(visual){
          const current=await background.latest(doc)
          const entry={id:group.id,paths:group.paths,title:group.title,revision:doc.revision,provider:b.provider,
            time:Date.now(),diagram:explanation}
          if(folder){
            Object.assign(entry,{folder:group.folder,ids:group.ids})
            if(review.scope?.visualSelection)entry.selection=review.scope.visualSelection
          }
          current.visuals=[entry,...(current.visuals||[]).filter(v=>v.id!==group.id||folder&&v.selection!==entry.selection)].slice(0,40)
          storage.put(doc,current)
          return {explanation,visual:entry}
        }
        return {explanation}
      }
      const q=String(b.question||'').trim()
      ensure(q&&q.length<=8000,'Schrijf een vraag van maximaal 8000 tekens.')
      const edit=b.edit===true
      const context=standalone?[]:b.hunk?chosen.filter(h=>h.id===b.hunk):chosen
      ensure(standalone||context.length,'Kies het diffblok opnieuw.')
      const point=capture(storage,doc,'before','Vóór opdracht · '+q)
      let result
      const session=state.sessions[b.provider],sessionDir=state.sessionDirs?.[b.provider]
      const active={id:b.chatId,ready:Promise.withResolvers(),extra:[],edit,language:b.language}
      if(b.provider==='codex'&&b.chatId)steering.set(root,active)
      const onSteer=fn=>active.ready.resolve(fn)
      try{
        try{
          result=await invoke(b.provider,root,{session,sessionDir,edit,prompt:promptFor(context,q,edit,b.language),onDelta,onSteer},signal)
          if(session)ensure(result.session===session,'De agent antwoordde in een andere sessie.')
        }catch(error){
          // Never replay edits or append to another client's active turn.
          if(edit||!session||error.code!=='SESSION_BUSY'||signal.aborted)throw error
          const page=await invoke(b.provider,root,{session,sessionDir,history:true},signal).catch(err=>{
            if(err.code!=='SESSION_BUSY')throw err
            return {messages:[]}
          })
          const recent=page.messages.slice(-12).map(m=>[m.role,m.text.slice(-1800)])
          const local=state.messages.filter(m=>m.local&&m.session===session&&m.provider===b.provider).slice(-5).map(m=>[[m.question,...(m.extra||[])].join('\n').slice(-3000),m.answer.slice(-3000)])
          const prompt=promptFor(context,'Gebruik deze eerdere berichten uitsluitend als context. Je antwoord blijft in Trace.\n'+JSON.stringify({recent,local})+'\nVraag: '+q,false,b.language)
          const reply=await invoke(b.provider,root,{analysis:true,edit:false,prompt,onDelta,onSteer},signal)
          result={answer:reply.answer,session,local:true}
        }
      }catch(error){
        // A stopped agent can already have written files, even without a reply.
        if(edit){
          const now=await load(root,base).catch(()=>null)
          if(now&&now.branch===doc.branch&&now.revision!==doc.revision){
            capture(storage,now,'task',q,{...taskDetails(doc,now,point,b.provider,edit,true),session:state.sessions[b.provider]})
          }
        }
        throw error
      }finally{
        active.ready.resolve(null)
        steering.delete(root)
      }
      const msg={time:Date.now(),local:result.local,extra:active.extra,id:standalone?undefined:group.id,paths:[...new Set(context.map(h=>h.path))].slice(0,12),
        title:standalone?'Zonder diff':group.title,provider:b.provider,question:q,turnId:result.turnId,assistantId:result.assistantId,
        contextIds:context.map(h=>h.id),
        answer:result.answer.slice(0,30000),edit,session:result.session}
      state.sessionLabels??={}
      if(state.sessions[b.provider]!==result.session&&state.sessionDirs)delete state.sessionDirs[b.provider]
      if(state.sessions[b.provider]!==result.session||!state.sessionLabels[b.provider])state.sessionLabels[b.provider]=q.replace(/\s+/g,' ').slice(0,120)
      if(doc.pull&&state.sessions[b.provider]!==result.session){state.sessionDirs??={};state.sessionDirs[b.provider]=root}
      state.sessions[b.provider]=result.session
      state.messages=[...state.messages,msg].slice(-60)
      storage.put(doc,state)
      const after=await load(root,base)
      const task={...taskDetails(doc,after,point,b.provider,edit),session:result.session,turnId:result.turnId,assistantId:result.assistantId}
      msg.newBlocks=task.ids
      msg.removed=task.removed
      msg.gone=doc.files.filter(f=>!after.files.some(n=>n.path===f.path)).map(f=>f.path)
      if(after.branch===doc.branch){
        msg.point=capture(storage,after,'task',q,task)
      }
      storage.put(doc,state)
      return expose(after)
    }finally{if(!background)jobs.delete(root);if(lock)storage.release(lock)}
  }
  const updates=new Set(['commitApply','gitSync','gitFetch','gitApply','gitConflict','link','toggle','approve','chat','plan','explain','quality','assessment','second','note','resolve','perform'])
  async function serialized(route,b,onDelta){
    if(!updates.has(route)||!b?.root)return api(route,b,onDelta)
    if(b.provider==='claude'&&['chat','plan','explain','second','assessment'].includes(route)){
      ensure(!storage.busy('login|claude'),'Rond eerst de aanmelding bij Claude Code af.')
    }
    // The session lock also covers the same provider conversation when it
    // is linked from a different checkout. This lock guards the worktree.
    const current=cache.get(projectKey(b))
    const key=current?.pull?'pull|'+projectKey(current):'project|'+(process.platform==='win32'?b.root.toLowerCase():b.root)
    if(['plan','explain','assessment','second'].includes(route)){
      const id='analysis:'+(b.taskId??b.root)
      ensure(!jobs.has(id),'Er loopt al een opdracht voor dit project.')
      const controller=new AbortController()
      jobs.set(id,controller)
      const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(12*60*1000)])
      let locked=false
      // Only serialize the final merge with writers. Never hold a lock during inference.
      async function latest(doc){
        while(!signal.aborted&&!(locked=storage.claim(key))){
          do{await delay(80)}while(!signal.aborted&&storage.busy(key))
          if(!signal.aborted)await fresh(doc)
        }
        ensure(!signal.aborted,'Opdracht gestopt.')
        return storage.get(doc)
      }
      try{return await api(route,b,onDelta,{signal,latest})}
      finally{if(locked)storage.release(key);jobs.delete(id)}
    }
    ensure(storage.claim(key),'Een opdracht voor dit project is nog bezig. Wacht tot die klaar is.')
    try{return await api(route,b,onDelta)}finally{storage.release(key)}
  }
  async function projected(route,b,onDelta){
    const result=await serialized(route,b,onDelta)
    if(!result?.groups||!b.reviewMode)return result
    const doc=cache.get(projectKey({root:result.root,branch:result.branch,base:result.base}))
    if(!doc||doc.revision!==result.revision)throw staleReview('De review is veranderd.')
    return selection.select(doc,b)
  }
  return {api:projected,busy:()=>!!(jobs.size||authenticating),close(){
    closing=true
    if(authenticating){authenticating.abort();storage.release('login|claude')}
    for(const job of jobs.values())job.abort()
  }}
}

export async function dispatch(service,line,emit){
  let requestId=null
  try{
    ensure(line.length<2e6,'Aanvraag te groot.')
    const request=JSON.parse(line)
    ensure(Number.isSafeInteger(request.requestId)&&request.requestId>0,'Ongeldige aanvraag.')
    requestId=request.requestId
    ensure(typeof request.endpoint==='string'&&request.data&&typeof request.data==='object'&&!Array.isArray(request.data),'Ongeldige gegevens.')
    const stream=emit&&request.endpoint==='chat'?(text,reset=false)=>emit({requestId:0,command:'stream',forRequest:requestId,text,reset}):undefined
    const value=await service.api(request.endpoint,request.data,stream)
    return {requestId,value}
  }catch(error){
    const response={requestId,error:error.message?.slice(0,1000)||'Onbekende fout'}
    if(error.code==='STAGE_REVIEW'){response.code=error.code;response.review=error.review}
    if(['STALE_REVIEW','SESSION_UNAVAILABLE','CLAUDE_AUTH_REQUIRED'].includes(error.code))response.code=error.code
    return response
  }
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const service=await start()
  const input=createInterface({input:process.stdin,crlfDelay:Infinity})
  // Requests may overlap so an in-progress agent command can be cancelled.
  input.on('line',async line=>{
    const response=await dispatch(service,line,event=>process.stdout.write(JSON.stringify(event)+'\n'))
    process.stdout.write(JSON.stringify(response)+'\n')
  })
  input.on('close',async()=>{await service.close();process.exit(0)})
}
