import {draftId} from './review.js'

// A check never changes the engine's active review. Replace the snapshot only
// after checking again whether the UI is still showing it and is free to reload.
export function createRefresh({current,paused,check,reload,failed,fresh}){
  let running=false,force=false,rejected
  async function poll(urgent=false){
    force||=urgent
    const before=current()
    if(!before||running||paused())return
    running=true
    const background=!force
    force=false
    try{
      const changed=rejected===before||await check(background)
      if(before!==current())return
      if(paused()){force||=changed;return}
      if(changed||rejected===before)await reload(before,rejected===before)
      else fresh()
    }catch(error){
      if(before===current()){
        force=true
        failed(error)
      }
    }finally{
      if(rejected!==current())rejected=undefined
      running=false
    }
  }
  function reject(){
    rejected=current()
    return poll(true)
  }
  return {poll,reject}
}

export function selectionAfterRefresh(groups,list,previous,path,block){
  if(!previous)return
  const exact=list.find(i=>groups[i].id===previous.id)
  if(exact!==undefined)return exact
  const ids=new Set(previous.ids)
  const inFile=list.filter(i=>groups[i].paths.includes(path))
  return (block?list.find(i=>groups[i].ids.includes(block)):undefined)
    ??inFile.find(i=>groups[i].ids.some(id=>ids.has(id)))
    ??inFile.find(i=>groups[i].title===previous.title)
    ??inFile[0]
    ??list.find(i=>groups[i].ids.some(id=>ids.has(id)))
}

// If a selection disappeared, offer its text for explicit recovery. Never
// silently move a question or write request to a different block or session.
export function recoverableDraft(drafts,doc,provider){
  const prefix=JSON.parse(draftId(doc,provider)).slice(0,5)
  for(const [key,text] of drafts){
    if(!text.trim())continue
    const parts=JSON.parse(key)
    if(!parts[5]||!prefix.every((v,i)=>v===parts[i]))continue
    const group=doc.groups.find(g=>g.id===parts[5])
    if(!group||parts[6]&&!group.ids.includes(parts[6]))return {key,text}
  }
}
