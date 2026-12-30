import {DatabaseSync} from 'node:sqlite'
import {homedir} from 'node:os'
import {basename,isAbsolute,join,relative,resolve,sep,win32} from 'node:path'

// Project names and ordering are optional desktop preferences. Never read conversation
// contents from Codex's database or depend on a particular version of its schema.
export function localProjects(home=process.env.CODEX_HOME||join(homedir(),'.codex')){
  let db
  try{
    db=new DatabaseSync(join(home,'.codex-global-state.sqlite'),{readOnly:true,timeout:250})
    const prefs=new Map()
    for(const {key,value} of db.prepare("SELECT key,value FROM settings WHERE key IN ('local-projects','project-order','unified-sidebar-project-order-v1')").all()){
      try{prefs.set(key,JSON.parse(value))}catch{}
    }
    const projects=Object.values(prefs.get('local-projects')||{}).filter(p=>
      typeof p?.name==='string'&&typeof p.id==='string'&&Array.isArray(p.rootPaths))
    const order=prefs.get('project-order')||prefs.get('unified-sidebar-project-order-v1')||[]
    const rank=new Map(order.map((id,i)=>[id.replace(/^codex:project:/,''),i]))
    return projects.sort((a,b)=>(rank.get(a.id)??Infinity)-(rank.get(b.id)??Infinity))
  }catch{return []}
  finally{db?.close()}
}

function canonical(path){
  return process.platform==='win32'?win32.toNamespacedPath(resolve(path)).toLowerCase():resolve(path)
}

// Compare components, so that "Project" does not cover "Project-copy" or another drive.
export function containsDir(parent,child){
  if(!parent||!child)return false
  const delta=relative(canonical(parent),canonical(child))
  return delta!=='..'&&!delta.startsWith('..'+sep)&&!isAbsolute(delta)
}

export function sessionProjects(root,rows,projects,provider){
  const groups=[],byId=new Map(),folders=new Map(),known=[]
  function add(name,path){
    const group={name,path,sessions:[]}
    groups.push(group)
    return group
  }
  for(const p of projects){
    const paths=p.rootPaths.filter(path=>typeof path==='string'&&isAbsolute(path))
    if(!paths.length)continue
    if(p.archived||p.isArchived||p.archivedAt||p.archived_at){
      if(provider==='codex'){
        byId.set(p.id,null)
        for(const path of paths)known.push({path,group:null})
      }
      continue
    }
    const group=add(p.name,paths[0])
    byId.set(p.id,group)
    for(const path of paths)known.push({path,group})
  }
  known.sort((a,b)=>canonical(b.path).length-canonical(a.path).length)
  const owning=path=>known.find(entry=>containsDir(entry.path,path))
  function fromFolder(path){
    const key=canonical(path)
    if(!folders.has(key))folders.set(key,add(basename(path)||path,path))
    return folders.get(key)
  }
  for(const row of rows){
    const cwd=row.cwd||root
    const owner=owning(cwd)
    const group=provider==='codex'&&byId.has(row.projectId)?byId.get(row.projectId):owner?owner.group:fromFolder(cwd)
    if(!group)continue
    group.sessions.push({...row,cwd})
  }
  const local=owning(root)
  const current=local?.group||[...folders.values()].filter(g=>containsDir(g.path,root))
    .sort((a,b)=>canonical(b.path).length-canonical(a.path).length)[0]||fromFolder(root)
  current.current=true
  if(local)current.path=local.path
  for(const group of folders.values())group.folderOnly=true
  for(const group of groups){
    group.sessions.sort((a,b)=>b.date-a.date)
    for(const item of group.sessions)item.external=group!==current||!containsDir(item.cwd,root)
  }
  // A project with only archived conversations should not reappear as an
  // empty folder, including when it happens to contain the current checkout.
  return groups.filter(g=>g.sessions.length)
}
