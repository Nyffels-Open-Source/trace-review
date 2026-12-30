import {lstat,open,readdir,realpath} from 'node:fs/promises'
import {homedir} from 'node:os'
import {isAbsolute,join,resolve,win32} from 'node:path'
import {containsDir} from './projects.mjs'
import {claudeArchivedIds} from './claude-archive.mjs'

export const sessionId=/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i

export function sameDir(a,b,windows=process.platform==='win32'){
  if(!a||!b)return false
  if(!windows)return resolve(a)===resolve(b)
  const normalize=path=>win32.toNamespacedPath(win32.resolve(path)).toLowerCase()
  return normalize(a)===normalize(b)
}

function clean(value,limit=160){
  return typeof value==='string'?value.replace(/[\s\u0000-\u001f]+/g,' ').trim().slice(0,limit):''
}

function title(...labels){
  for(const value of labels){
    const text=clean(value)
    if(text&&!sessionId.test(text))return text
  }
  return 'Gesprek zonder titel'
}

// Codex can retain rows marked as active after the local session was moved
// to archived_sessions or removed. Check metadata only, never read the chat.
export async function activeCodexFile(thread,home=process.env.CODEX_HOME||join(homedir(),'.codex')){
  const file=thread.path
  if(thread.archived||thread.isArchived||thread.archivedAt||thread.archived_at||
    thread.projectArchived||thread.project?.archived||thread.project?.isArchived||thread.project?.archivedAt)return false
  if(typeof file!=='string'||!isAbsolute(file)||!containsDir(join(home,'sessions'),file))return false
  try{return (await lstat(file)).isFile()}
  catch{return false}
}

export async function codexSessions(root,rpc,onlyId,home){
  const found=new Map(),seen=new Set()
  let cursor
  do{
    const params={limit:100,archived:false,useStateDbOnly:true,currentAccountOnly:true,
      sortKey:'updated_at',sortDirection:'desc',modelProviders:[],sourceKinds:['cli','vscode','exec','appServer']}
    if(root)params.cwd=root
    if(onlyId)params.includedThreadIds=[onlyId]
    if(cursor)params.cursor=cursor
    const {data,nextCursor}=await rpc('thread/list',params)
    const candidates=data.filter(thread=>sessionId.test(thread.id)&&(!onlyId||thread.id===onlyId)&&
      !thread.parentThreadId&&!thread.attachedToThreadId&&!thread.attachedThreadParentId&&!thread.ephemeral&&
      !thread.source?.subAgent&&!thread.source?.subagent&&typeof thread.cwd==='string'&&isAbsolute(thread.cwd)&&
      (!root||sameDir(thread.cwd,root))&&!found.has(thread.id))
    const active=await Promise.all(candidates.map(thread=>activeCodexFile(thread,home)))
    for(const [index,thread] of candidates.entries()){
      if(!active[index]||found.has(thread.id))continue
      const item={id:thread.id,cwd:thread.cwd,projectId:thread.projectId,
        label:title(thread.name,thread.preview),branch:clean(thread.gitInfo?.branch,110),
        date:(thread.updatedAt||thread.createdAt)*1000,busy:thread.status?.type==='active'}
      Object.defineProperty(item,'file',{value:thread.path})
      found.set(thread.id,item)
    }
    if(!nextCursor||onlyId&&found.size)break
    if(seen.has(nextCursor))throw Error('Codex herhaalt dezelfde pagina. Vernieuw de sessielijst.')
    seen.add(nextCursor)
    cursor=nextCursor
  }while(cursor)
  return [...found.values()].sort((a,b)=>b.date-a.date)
}

function claudeMetadata(records,id,root,date){
  let custom,auto,summary,prompt,last,cwd,branch,archived=false,sidechain=false
  for(const entry of records){
    if(!entry||entry.sessionId&&entry.sessionId!==id)continue
    if(entry.isSidechain)sidechain=true
    if(entry.cwd&&!cwd)cwd=entry.cwd
    if(entry.relocatedCwd)cwd=entry.relocatedCwd
    if(entry.gitBranch)branch=entry.gitBranch
    if(typeof entry.archived==='boolean')archived=entry.archived
    else if(typeof entry.isArchived==='boolean')archived=entry.isArchived
    else if(Object.hasOwn(entry,'archivedAt'))archived=!!entry.archivedAt
    else if(['archive','session-archive','archived'].includes(entry.type))archived=true
    else if(['unarchive','session-unarchive','unarchived'].includes(entry.type))archived=false
    if(entry.type==='custom-title')custom=entry.customTitle
    if(entry.type==='ai-title')auto=entry.aiTitle
    if(entry.type==='summary')summary=entry.summary
    if(entry.type==='last-prompt')last=entry.lastPrompt
    if(entry.type!=='user'||entry.isMeta||prompt)continue
    const content=entry.message?.content
    const text=clean(Array.isArray(content)?content.find(c=>c?.type==='text')?.text:content)
    if(text&&!/^<(?:local-command|command-|system-|task-|ide_)/.test(text))prompt=text
  }
  cwd||=root
  if(archived||sidechain||typeof cwd!=='string'||!isAbsolute(cwd)||root&&!sameDir(cwd,root)||!(custom||auto||summary||prompt||last))return
  return {id,cwd,label:title(custom,auto,summary,prompt,last),branch:clean(branch,110),date}
}

// Read only bounded excerpts of local transcripts. Never return message bodies to the picker.
async function claudeItem(dir,id,root){
  const handle=await open(join(dir,id+'.jsonl'),'r')
  try{
    const {size,mtimeMs}=await handle.stat()
    const block=65536,parts=[]
    for(const pos of size>2*block?[0,size-block]:[0]){
      const buf=Buffer.alloc(Math.min(size,size>2*block?block:size))
      const {bytesRead}=await handle.read(buf,0,buf.length,pos)
      const lines=buf.toString('utf8',0,bytesRead).split('\n')
      if(pos)lines.shift()
      if(pos+bytesRead<size)lines.pop()
      for(const line of lines){
        if(!line)continue
        try{parts.push(JSON.parse(line))}catch{/* Partial record while a session is being written. */}
      }
    }
    const item=claudeMetadata(parts,id,root,mtimeMs)
    if(item)Object.defineProperty(item,'file',{value:join(dir,id+'.jsonl')})
    return item
  }finally{await handle.close()}
}

export async function claudeSessions(root,onlyId,configDir,desktopRoots=configDir?[]:undefined){
  const projects=join(configDir||process.env.CLAUDE_CONFIG_DIR||join(homedir(),'.claude'),'projects')
  const key=root?.replace(/[^a-zA-Z0-9]/g,'-')
  let entries
  try{entries=await readdir(projects,{withFileTypes:true})}
  catch(error){if(error.code==='ENOENT')return [];throw error}
  const hidden=await claudeArchivedIds(desktopRoots)
  if(onlyId&&hidden.has(onlyId.toLowerCase()))return []
  const found=new Map(),duplicates=new Set()
  for(const {name} of entries.filter(e=>e.isDirectory())){
    const dir=join(projects,name)
    if(key){
      const match=key.length>200?name.startsWith(key.slice(0,200)+'-'):sameDir(join(projects,key),dir)
      if(!match)continue
    }
    let files
    try{
      if(!sameDir(await realpath(dir),dir))continue
      files=await readdir(dir,{withFileTypes:true})
    }catch(error){if(error.code==='ENOENT')continue;throw error}
    const ids=files.filter(f=>f.isFile()&&f.name.endsWith('.jsonl')).map(f=>f.name.slice(0,-6))
      .filter(id=>sessionId.test(id)&&(!onlyId||onlyId===id)&&!hidden.has(id.toLowerCase()))
    for(let i=0;i<ids.length;i+=6){
      const batch=await Promise.all(ids.slice(i,i+6).map(id=>claudeItem(dir,id,root).catch(error=>{
        if(error.code!=='ENOENT')throw error
      })))
      for(const row of batch.filter(Boolean)){
        if(found.has(row.id))duplicates.add(row.id)
        else found.set(row.id,row)
      }
    }
  }
  // An ID copied to several projects cannot be resumed unambiguously by the CLI.
  return [...found.values()].filter(row=>!duplicates.has(row.id)).sort((a,b)=>b.date-a.date)
}
