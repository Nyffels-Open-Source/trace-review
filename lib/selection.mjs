import {assign,readEdits,overlapping} from './attribution.mjs'
import {fileVersion} from './conversations.mjs'
import {view,projectKey} from './store.mjs'
import {hash,staleReview} from './git.mjs'
import {layer,orderGroups} from './impact.mjs'

const modes=['all','session','last','uncertainSession','uncertainLast']
export function createSelection(storage,invoke,withCodex){
  const sources=new Map(),history=new Map(),legacy=new Map()
  const key=(doc,provider,id)=>[projectKey(doc),provider,id].join('|')
  const remember=(doc,provider,item)=>{
    if(!item?.file)return
    if(sources.size>=20)sources.clear()
    sources.set(key(doc,provider,item.id),{file:item.file,cwd:item.cwd})
  }
  async function edits(doc,provider,id){
    const k=key(doc,provider,id)
    let source=sources.get(k)
    const missing={turns:[],partial:true}
    try{
      if(!source){
        const rows=await invoke(provider,doc.root,{list:true,session:id},AbortSignal.timeout(45000))
        remember(doc,provider,rows.find(r=>r.id===id))
        source=sources.get(k)
      }
      if(!source)return missing
      const version=await fileVersion(source.file)
      const cache=history.get(k)
      if(cache?.version===version)return cache
      const result=await readEdits(source.file,provider,id,doc.root,source.cwd)
      if(withCodex&&provider==='codex'){
        try{
          const extra=await invoke(provider,doc.root,{session:id,sessionDir:source.cwd,editHistory:true},AbortSignal.timeout(24000))
          const existing=new Map(result.turns.map(t=>[t.id,t]))
          for(const t of extra.turns){
            const known=existing.get(t.id)
            if(known)for(const stamp of t.edits)known.edits.add(stamp)
            else result.turns.push(t)
          }
          result.turns.sort((a,b)=>a.time-b.time)
          result.partial||=extra.partial
        }catch{result.partial=true}
      }
      result.version=version
      if(history.size>=12)history.clear()
      history.set(k,result)
      return result
    }catch{return missing}
  }
  function tasks(doc,state,timeline){
    const points=new Map(timeline.map(p=>[p.id,p]))
    const tasks=timeline.filter(t=>t.kind==='task'&&t.session).map(t=>({...t}))
    for(const msg of state.messages){
      const point=points.get(msg.point)
      if(point?.session)continue
      const ids=msg.newBlocks||[]
      let mixed=ids
      if(msg.edit&&ids.length&&point?.start&&point.anchor===doc.anchor){
        const k=projectKey(doc)+'|'+point.id
        if(!legacy.has(k)){
          try{
            const before=storage.snapshot(doc,point.start),after=storage.snapshot(doc,point.id)
            if(before.anchor===after.anchor){
              if(legacy.size>=160)legacy.clear()
              legacy.set(k,overlapping(before,{files:after.files.filter(f=>!f.blocked)}))
            }
          }catch{/* Historical versions may have expired. */}
        }
        mixed=legacy.get(k)||ids
      }
      tasks.push({time:msg.time,session:msg.session,provider:msg.provider,edit:msg.edit,turnId:msg.turnId,
        assistantId:msg.assistantId,ids,mixed})
    }
    return tasks.sort((a,b)=>a.time-b.time)
  }
  async function select(doc,b,guard=false){
    const state=storage.get(doc),provider=b.reviewProvider||b.provider
    const id=state.sessions[provider]
    let mode=b.reviewMode||'all'
    if(mode==='auto')mode=id&&!doc.pull?'session':'all'
    if(!modes.includes(mode))throw Error('Kies een geldige selectie.')
    if(mode!=='all'&&!id){
      if(guard)throw staleReview('De gekoppelde sessie is veranderd.')
      mode='all'
    }
    const timeline=storage.timeline(doc)
    let allow,scope={mode}
    if(mode!=='all'){
      const data=await edits(doc,provider,id)
      if(storage.get(doc).sessions[provider]!==id)throw staleReview('De gekoppelde sessie is veranderd.')
      const result=assign(doc,tasks(doc,state,timeline),data,provider,id)
      const uncertain=mode.startsWith('uncertain')
      allow=uncertain?result.unknown:mode==='session'?result.mine:result.last
      scope={mode,uncertain,unknown:result.unknown.size,mine:result.mine.size,last:result.last.size,partial:result.partial,
        hasTasks:result.hasTasks,version:data.version,token:hash([mode,id,provider,[...allow]])}
      if(guard&&b.reviewToken!==scope.token)throw staleReview('De sessieselectie is gewijzigd. Bekijk de vernieuwde lijst.')
    }else if(guard&&b.reviewToken)throw staleReview('De selectie is gewijzigd.')
    const data=view(doc,state,allow)
    if(allow)scope.visualSelection=hash([mode,id,provider])
    data.folderVisuals=data.folderVisuals.filter(v=>v.selection===scope.visualSelection)
    for(const report of ['assessment','second'])if(data[report]?.selection!==scope.token)data[report]=undefined
    for(const g of data.groups)g.layer=[...new Set(g.paths.map(layer))].join(' · ')
    return {...data,scope,timeline,order:orderGroups(data.groups)}
  }
  async function changed(doc,b){
    if(!b.reviewVersion||!b.reviewProvider)return false
    const id=storage.get(doc).sessions[b.reviewProvider]
    const source=sources.get(key(doc,b.reviewProvider,id))
    return !source||await fileVersion(source.file).catch(()=>null)!==b.reviewVersion
  }
  return {select,remember,changed}
}
