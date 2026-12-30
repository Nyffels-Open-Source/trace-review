import {open,readdir,readFile,stat} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join,relative,resolve,isAbsolute,sep} from 'node:path'
import {sensitive,hash} from './git.mjs'

const pageSize=24
const contentText=content=>typeof content==='string'?content:Array.isArray(content)?
  content.filter(p=>p?.type==='text'&&typeof p.text==='string').map(p=>p.text).join('\n'):''
const clipped=value=>value.length>80000?value.slice(0,80000)+'\n… [ingekort in Trace]':value
const localPath=(root,path)=>{
  if(typeof path!=='string'||!path)return
  const rel=relative(root,resolve(root,path)).split(sep).join('/')
  if(rel&&!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('../')&&!sensitive(rel))return rel
}

// Only actual user and agent text crosses IPC. Tool input, tool output,
// reasoning, developer messages and absolute paths stay out of the transcript.
export function codexPage(page,root,cwd=root){
  const messages=[]
  for(const turn of [...page.data].reverse()){
    const paths=new Set()
    let last
    for(const item of turn.items||[]){
      if(item.type==='fileChange'&&item.status==='completed'){
        for(const entry of item.changes||[]){
          const path=typeof entry.path==='string'&&entry.path?localPath(root,resolve(cwd,entry.path)):null
          if(path)paths.add(path)
        }
        continue
      }
      const user=item.type==='userMessage'
      if(!user&&item.type!=='agentMessage')continue
      const text=user?contentText(item.content):item.text
      if(!text?.trim()||!item.id)continue
      const row={key:turn.id+'/'+item.id,turn:turn.id,id:item.id,role:user?'user':'assistant',
        text:clipped(text),date:(user?turn.startedAt:turn.completedAt)*1000||undefined}
      messages.push(row)
      if(!user)last=row
    }
    if(last&&paths.size)last.paths=[...paths].slice(0,30)
  }
  return {messages,cursor:page.nextCursor||null,busy:page.data[0]?.status==='inProgress'}
}

// Walk complete JSONL records backwards, keeping UTF-8 byte offsets stable when
// the CLI appends data. A large tool record never needs to fit in memory.
export async function* backwards(file,end,limit=16*1024*1024){
  const handle=await open(file,'r')
  try{
    const size=(await handle.stat()).size
    let pos=Math.min(size,end??size),tail=Buffer.alloc(0),skip=false
    const floor=Math.max(0,pos-limit)
    while(pos>floor){
      const length=Math.min(pos-floor,65536)
      pos-=length
      const buffer=Buffer.alloc(length)
      const {bytesRead}=await handle.read(buffer,0,length,pos)
      if(bytesRead!==length)throw Error('Het gesprek is gewijzigd. Laad het opnieuw.')
      let right=length
      for(let i=length-1;i>=0;i--){
        if(buffer[i]!==10)continue
        if(!skip)yield {offset:pos+i+1,line:Buffer.concat([buffer.subarray(i+1,right),tail]).toString('utf8')}
        tail=Buffer.alloc(0);skip=false;right=i
      }
      if(!skip){
        if(right+tail.length>2000000){skip=true;tail=Buffer.alloc(0);yield {skipped:true}}
        else tail=Buffer.concat([buffer.subarray(0,right),tail])
      }
    }
    if(!pos&&!skip)yield {offset:0,line:tail.toString('utf8')}
    if(pos)yield {offset:pos,more:true}
  }finally{await handle.close()}
}

export async function claudePage(file,id,cursor){
  const end=cursor==null?undefined:Number(cursor)
  if(end!==undefined&&(!Number.isSafeInteger(end)||end<=0))throw Error('Ongeldige positie in het gesprek.')
  const messages=[],seen=new Set()
  let next=null
  for await(const {offset,line,more} of backwards(file,end)){
    if(more){next=String(offset);break}
    if(!line)continue
    let e
    try{e=JSON.parse(line)}catch{continue}
    if(e.sessionId!==id||e.isMeta||e.isSidechain||e.isCompactSummary||!['user','assistant'].includes(e.type))continue
    const text=contentText(e.message?.content)
    if(!text.trim()||/^<(?:local-command|command-|system-|task-|ide_)/.test(text))continue
    const key=e.uuid||String(offset)
    if(seen.has(key))continue
    seen.add(key)
    messages.push({key,id:key,role:e.type,text:clipped(text),date:Date.parse(e.timestamp)||undefined})
    if(messages.length>=pageSize){next=offset?String(offset):null;break}
  }
  return {messages:messages.reverse(),cursor:next}
}

export async function codexWorking(file){
  // Separate app-server processes often report "notLoaded" even when the
  // desktop client is running a turn. Check the last persisted lifecycle event.
  for await(const {line} of backwards(file,undefined,2*1024*1024)){
    if(!line||!line.includes('"event_msg"'))continue
    let event
    try{event=JSON.parse(line)}catch{continue}
    if(event.type!=='event_msg')continue
    if(['task_complete','turn_aborted','turn_complete','task_cancelled'].includes(event.payload?.type))return false
    if(event.payload?.type==='task_started')return true
  }
  return false
}

export async function claudeWorking(id,home=process.env.CLAUDE_CONFIG_DIR||join(homedir(),'.claude')){
  const dir=join(home,'sessions')
  const entries=await readdir(dir,{withFileTypes:true}).catch(()=>[])
  for(const f of entries){
    if(!f.isFile()||!f.name.endsWith('.json'))continue
    try{
      const data=JSON.parse(await readFile(join(dir,f.name),'utf8'))
      if(data.sessionId!==id||!Number.isInteger(data.pid)||data.pid<=0||!data.status||data.status==='idle')continue
      process.kill(data.pid,0) // existence check, sends no signal
      return true
    }catch{/* Stale process record or a session that just ended. */}
  }
  return false
}

export async function fileVersion(file){
  const info=await stat(file)
  return hash([info.size,info.mtimeMs,info.ino])
}

export function claudeStream(onDelta){
  let final,assistantId
  return {
    accept(line){
      let e
      try{e=JSON.parse(line)}catch{return}
      const event=e.event
      if(e.type==='stream_event'&&event?.type==='content_block_delta'&&event.delta?.type==='text_delta'){
        onDelta?.(event.delta.text)
      }
      if(e.type==='assistant'&&contentText(e.message?.content))assistantId=e.uuid
      if(e.type==='result')final=e
    },
    finish(){return {final,assistantId}}
  }
}
