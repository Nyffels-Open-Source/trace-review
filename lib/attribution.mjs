import {structuredPatch} from 'diff'
import {relative,resolve,isAbsolute,sep} from 'node:path'
import {backwards} from './conversations.mjs'
import {hash,sensitive} from './git.mjs'
import {flat} from './analysis.mjs'

const changed=lines=>lines.filter(l=>l[0]==='+'||l[0]==='-')
const key=(path,lines)=>hash([path,changed(lines)])
const turnsLimit=500
const pathOf=(root,cwd,name)=>{
  if(typeof name!=='string'||!name)return
  const p=relative(root,resolve(cwd,name)).split(sep).join('/')
  if(p&&p!=='..'&&!p.startsWith('../')&&!isAbsolute(p)&&!sensitive(p))return p
}

function newTurn(id,time){
  return {id,time:Date.parse(time)||0,edits:new Set(),assistants:new Set()}
}
function save(turn,path,lines){
  if(!turn||!path||!Array.isArray(lines)||!lines.every(v=>typeof v==='string'))return
  const diff=changed(lines)
  if(diff.length&&diff.some(l=>l.slice(1).trim()))turn.edits.add(key(path,diff))
}
function unified(turn,path,text){
  if(typeof text!=='string')return
  for(const h of text.replace(/\r\n/g,'\n').split(/^@@.*$/m).slice(1))save(turn,path,h.split('\n'))
}
function rewrite(turn,path,before,after){
  if(typeof before!=='string'||typeof after!=='string'||before.length+after.length>1000000)return
  for(const h of structuredPatch('',path||'',before.replace(/\r\n/g,'\n'),after.replace(/\r\n/g,'\n'),'','',{timeout:100})?.hunks||[])save(turn,path,h.lines)
}
function patch(turn,root,cwd,text){
  if(typeof text!=='string')return
  for(const part of text.replace(/\r\n/g,'\n').split(/^\*\*\* (?:Update|Add|Delete) File: /m).slice(1)){
    const [name,...lines]=part.split('\n')
    const p=pathOf(root,cwd,name)
    const parts=lines.join('\n').split(/^@@.*$/m)
    for(const h of parts)save(turn,p,h.split('\n'))
  }
}

// Keep successful edit fingerprints and turn IDs only. No shell command,
// file mention, user prompt or unconfirmed tool call establishes authorship.
export function historicalTurns(records,provider,session,root,cwd=root){
  const turns=[],pending=new Map()
  let turn,partial=false
  for(const record of records){
    try{
      if(provider==='claude'){
        const e=record,blocks=e.message?.content
        if(e.sessionId!==session||e.isSidechain||e.isMeta||e.isCompactSummary)continue
        const tool=Array.isArray(blocks)&&blocks.find(b=>b?.type==='tool_result')
        const prompt=Array.isArray(blocks)?blocks.find(b=>b?.type==='text')?.text:blocks
        if(e.type==='user'&&!tool&&e.uuid&&typeof prompt==='string'&&prompt.trim()&&!/^<(?:local-command|command-|system-|task-|ide_)/.test(prompt)){
          turn=newTurn(e.uuid,e.timestamp);turns.push(turn)
        }
        if(!turn)continue
        if(e.type==='assistant'&&e.uuid)turn.assistants.add(e.uuid)
        if(e.type==='assistant'&&Array.isArray(blocks)){
          for(const b of blocks)if(b?.type==='tool_use'&&b.id&&['Edit','Write','MultiEdit'].includes(b.name))pending.set(b.id,{turn,input:b.input})
        }
        if(!tool||tool.is_error)continue
        const result=e.toolUseResult,call=pending.get(tool.tool_use_id)
        if(call&&call.turn!==turn)continue
        const path=pathOf(root,e.cwd||cwd,result?.filePath||call?.input?.file_path)
        if(!path||result?.userModified)continue
        if(result?.structuredPatch?.length){
          for(const h of result.structuredPatch)save(turn,path,h.lines)
        }else if(result?.type==='create'||typeof result?.originalFile==='string'&&typeof result?.content==='string'){
          rewrite(turn,path,result.originalFile||'',result.content)
        }else if(call&&typeof call.input?.old_string==='string'&&typeof call.input.new_string==='string'){
          rewrite(turn,path,call.input.old_string,call.input.new_string)
        }
      }else{
        const p=record.payload||record
        if(p.type==='task_started'||p.type==='user_message'&&(!turn||turn.user)){
          turn=newTurn(p.turn_id||record.timestamp,record.timestamp);turns.push(turn)
        }
        if(!turn)continue
        if(p.type==='user_message')turn.user=true
        if(p.type==='patch_apply_end'&&p.success===true){
          for(const [name,value] of Object.entries(p.changes||{})){
            const path=pathOf(root,cwd,name)
            if(value.type==='add')rewrite(turn,path,'',value.content)
            else if(value.type==='delete')rewrite(turn,path,value.content,'')
            else unified(turn,path,value.unified_diff)
          }
        }
        if(p.type==='fileChange'&&p.status==='completed'){
          for(const v of p.changes||[]){
            const path=pathOf(root,cwd,v.path)
            if(v.kind?.type==='add'&&!/^@@/m.test(v.diff))rewrite(turn,path,'',v.diff)
            else if(v.kind?.type==='delete'&&!/^@@/m.test(v.diff))rewrite(turn,path,v.diff,'')
            else unified(turn,path,v.diff)
          }
        }
        if(p.type==='custom_tool_call'&&/(?:^|\.)apply_patch$/.test(p.name)&&p.call_id)pending.set(p.call_id,{turn,input:p.input})
        if(p.type==='custom_tool_call_output'&&pending.has(p.call_id)){
          const call=pending.get(p.call_id)
          pending.delete(p.call_id)
          const out=Array.isArray(p.output)?p.output[0]?.text:p.output
          let parsed
          try{parsed=JSON.parse(out)}catch{}
          if(call.turn===turn&&(parsed?.metadata?.exit_code===0||/^Success\. Updated the following files/m.test(out||'')))patch(turn,root,cwd,call.input)
        }
      }
    }catch{partial=true}
  }
  return {turns:turns.slice(-turnsLimit),partial:partial||turns.length>turnsLimit}
}

export async function readEdits(file,provider,id,root,cwd){
  const entries=[]
  let partial=false
  for await(const {line,more,skipped} of backwards(file,undefined,32*1024*1024)){
    if(more||entries.length>=15000){partial=true;break}
    if(skipped){partial=true;continue}
    if(!line)continue
    try{
      const e=JSON.parse(line)
      if(provider==='claude'?['user','assistant'].includes(e.type):
        ['task_started','user_message','patch_apply_end','fileChange','custom_tool_call','custom_tool_call_output'].includes(e.payload?.type))entries.push(e)
    }catch{partial=true}
  }
  const parsed=historicalTurns(entries.reverse(),provider,id,root,cwd)
  return {...parsed,partial:partial||parsed.partial}
}

// Compare the changed ranges in the common Git base, excluding context.
// A replacement of an earlier uncommitted block cannot be credited wholesale.
function positions(h){
  const out=new Set()
  let n=h.oldStart||1
  for(const l of h.lines){
    if(l[0]==='-'||l[0]==='+')out.add(n)
    if(l[0]===' '||l[0]==='-')n++
  }
  return out
}
export function overlapping(before,after){
  const occupied=new Map(before.files.map(f=>[f.path,f.blocked?null:new Set(f.hunks.flatMap(h=>[...positions(h)]))]))
  return flat(after).filter(h=>{
    if(!occupied.has(h.path))return false
    const old=occupied.get(h.path)
    return !old||[...positions(h)].some(n=>old.has(n))
  }).map(h=>h.id)
}

export function assign(doc,tasks,history,provider,session){
  const local=new Map(),unknown=new Set(),mine=new Set(),last=new Set()
  const current=flat(doc),allIds=new Set(current.map(h=>h.id))
  const own=tasks.filter(t=>t.session===session&&t.provider===provider)
  for(const task of tasks){
    if(!task.edit)continue
    for(const id of task.ids||[]){
      if(!allIds.has(id))continue
      if(!local.has(id))local.set(id,[])
      local.get(id).push(task)
    }
  }
  const latest=own.at(-1),external=history.turns.at(-1)
  const linked=(t,ext)=>t&&ext&&((t.turnId&&ext.id===t.turnId)||(t.assistantId&&ext.assistants.has(t.assistantId)))
  const same=linked(latest,external)
  const useLocal=latest&&(!external||same||latest.time>external.time)
  const counts=new Map(),events=new Map()
  for(const h of current){
    const stamp=key(h.path,h.lines)
    counts.set(stamp,(counts.get(stamp)||0)+1)
  }
  for(const t of history.turns)for(const stamp of t.edits)events.set(stamp,t)
  for(const h of current){
    const stamp=key(h.path,h.lines)
    const event=counts.get(stamp)===1?events.get(stamp):undefined
    const matches=local.get(h.id)||[]
    const hit=matches.at(-1)
    if(h.omitted||matches.length>1||hit?.mixed?.includes(h.id)||hit&&!hit.session){
      unknown.add(h.id);continue
    }
    if(hit&&!own.includes(hit)){
      if(event)unknown.add(h.id)
      continue
    }
    if(!hit&&!event){unknown.add(h.id);continue}
    mine.add(h.id)
    if(useLocal?hit===latest||same&&event===external:event&&event===external)last.add(h.id)
  }
  return {mine,last,unknown,partial:history.partial,hasTasks:!!(own.length||history.turns.length)}
}
