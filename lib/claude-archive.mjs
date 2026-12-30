import {open,readdir,stat} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join} from 'node:path'

// Claude Desktop and its CLI can have different IDs for the same conversation.
// Desktop stores its archive state outside the CLI's project transcripts.
const cached=new Map()
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const local=/^local_[a-f0-9-]+\.json$/i
const missing=e=>e.code==='ENOENT'||e.code==='ENOTDIR'
async function entries(dir){
  try{return await readdir(dir,{withFileTypes:true})}
  catch(e){if(missing(e))return [];throw e}
}
async function dirs(root){
  return (await entries(root)).filter(d=>d.isDirectory()).map(d=>d.name)
}
export async function claudeDesktopRoots(home=homedir(),env=process.env){
  const found=new Set()
  const add=dir=>found.add(join(dir,'claude-code-sessions'))
  for(const roaming of new Set([env.APPDATA,join(home,'AppData','Roaming')].filter(Boolean)))add(join(roaming,'Claude'))
  for(const base of new Set([env.LOCALAPPDATA,join(home,'AppData','Local')].filter(Boolean))){
    for(const dir of await dirs(join(base,'Claude-Data'))){
      if(/^claude_[a-z0-9]+$/i.test(dir))add(join(base,'Claude-Data',dir))
    }
    for(const dir of await dirs(join(base,'Packages'))){
      if(/^claude_[a-z0-9]+$/i.test(dir))add(join(base,'Packages',dir,'LocalCache','Roaming','Claude'))
    }
  }
  if(process.platform==='darwin')add(join(home,'Library','Application Support','Claude'))
  return [...found]
}

async function metadata(path,project){
  try{
    const info=await stat(path,{bigint:true})
    if(!info.isFile()||info.size>16n*1024n*1024n)throw Error('Ongeldige sessiemetadata.')
    const stamp=[info.ino,info.size,info.mtimeNs,info.ctimeNs].join('/')
    const previous=cached.get(path)
    if(previous?.stamp===stamp)return previous.value
    const handle=await open(path,'r')
    try{
      const data=JSON.parse((await handle.readFile('utf8')).replace(/^\uFEFF/,''))
      // Cache only archive flags and IDs, never the full desktop record.
      const value=project(data)
      if(cached.size>=4096)cached.clear()
      cached.set(path,{stamp,value})
      return value
    }finally{await handle.close()}
  }catch(e){
    if(missing(e)){cached.delete(path);return}
    throw Error('De archiefstatus van Claude Desktop kon niet worden gelezen. Vernieuw de sessielijst.')
  }
}

async function account(dir,hidden){
  const files=(await entries(dir)).filter(entry=>entry.isFile()).map(entry=>entry.name)
  const ids=new Set()
  if(files.includes('archived-sessions.idx')){
    const index=await metadata(join(dir,'archived-sessions.idx'),data=>{
      const list=Array.isArray(data)?data:data.archived
      if(!Array.isArray(list))throw Error('Ongeldige archiefindex.')
      return list.filter(x=>typeof x==='string')
    })
    for(const id of index||[])ids.add(id)
  }
  for(const name of files)if(name.startsWith('deleted_'))ids.add('local_'+name.slice(8))
  const records=files.filter(name=>local.test(name))
  const mapped=new Set()
  for(let i=0;i<records.length;i+=8){
    await Promise.all(records.slice(i,i+8).map(async name=>{
      const item=await metadata(join(dir,name),data=>({
        desktop:data.sessionId,cli:data.cliSessionId,
        archived:!!(data.isArchived||data.archived||data.archivedAt||data.archived_at||data.isDeleted)
      }))
      if(!item)return
      const key=name.slice(0,-5),desktop=item.desktop||key
      const cli=uuid.test(item.cli)?item.cli:key.slice(6)
      if(!uuid.test(cli))return
      mapped.add(key);mapped.add(desktop)
      if(item.archived||ids.has(key)||ids.has(desktop)||ids.has(cli))hidden.add(cli.toLowerCase())
    }))
  }
  // Old installations use the CLI UUID itself in the archive index.
  for(const id of ids){
    const cli=id.replace(/^local_/,'')
    if(!mapped.has(id)&&uuid.test(cli))hidden.add(cli.toLowerCase())
  }
}

export async function claudeArchivedIds(roots){
  const hidden=new Set()
  for(const root of roots??await claudeDesktopRoots()){
    for(const user of await dirs(root)){
      const dir=join(root,user)
      for(const org of await dirs(dir))await account(join(dir,org),hidden)
    }
  }
  return hidden
}
