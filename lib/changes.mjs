import {watch} from 'node:fs'
import {collect} from './git.mjs'

// A notification is only a hint. Git decides what actually changed and every
// review action still verifies the revision independently of this monitor.
export function changeMonitor({observe=watch,read=collect,now=Date.now}={}){
  let watcher,root,verified,expires=0
  function invalidate(){verified=undefined}
  function close(){
    watcher?.close()
    watcher=undefined
    root=undefined
    invalidate()
  }
  function follow(path){
    if(watcher&&root===path)return
    close()
    root=path
    try{
      const current=observe(path,{recursive:true,persistent:false},invalidate)
      watcher=current
      current.on('error',()=>{if(watcher===current)close()})
    }catch{
      // Locked folders and filesystems without notifications use polling.
      close()
    }
  }
  async function stale(doc,background){
    if(background&&watcher&&root===doc.root&&verified===doc.revision&&now()<expires)return false
    // Clear before reading so a save during the comparison triggers another check.
    const token={}
    verified=token
    const latest=await read(doc.root,doc.base)
    if(verified===token){
      verified=latest.revision
      expires=now()+30000
    }
    return latest.revision!==doc.revision
  }
  return {follow,stale,close}
}
