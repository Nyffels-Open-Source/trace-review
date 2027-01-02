import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,realpath,writeFile,readFile,rm,appendFile,mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {start,dispatch} from '../engine.mjs'
import {git} from '../lib/git.mjs'
import {originalApp,linePrompt} from '../lib/agents.mjs'
import {codexPage,claudePage,claudeStream,codexWorking,claudeWorking} from '../lib/conversations.mjs'
import {chatMarkup,mergePage,conversationLinks,renderConversation} from '../web/conversation.js'

const id='20000000-0000-4000-8000-000000000311'
const other='20000000-0000-4000-8000-000000000322'
async function fixture(t){
  const dir=await realpath(await mkdtemp(join(tmpdir(),'trace-chat-')))
  t.after(async()=>{
    for(const service of t.services||[])service.close()
    await rm(dir,{recursive:true,force:true})
  })
  return dir
}
test('Codex turns are ordered and expose neither hidden reasoning nor tool arguments or output',()=>{
  const root=process.cwd()
  const page=codexPage({nextCursor:'older',data:[
    {id:'turn2',status:'inProgress',items:[
      {type:'fileChange',status:'completed',changes:[{path:join(root,'src','x.ts')},{path:join(root,'..','other.txt')},{path:'.env'}]},
      {type:'agentMessage',id:'a',text:'antwoord'}]},
    {id:'turn1',items:[{type:'userMessage',id:'q',content:[{type:'text',text:'vraag'},{type:'image',url:'verborgen'}]},
      {type:'reasoning',text:'verborgen'},{type:'functionCallOutput',output:'verborgen'}]}
  ]},root)
  assert.deepEqual(page.messages.map(m=>m.text),['vraag','antwoord'])
  assert.deepEqual(page.messages[1].paths,['src/x.ts'])
  assert.equal(page.cursor,'older')
  assert.equal(page.busy,true)
  assert.doesNotMatch(JSON.stringify(page),/verborgen/)
})
test('Claude paginates UTF-8 by stable file offsets, even as the file grows, without metadata or tool-only messages',async t=>{
  const dir=await fixture(t),file=join(dir,'history.jsonl')
  const row=(n,content,props={})=>JSON.stringify({sessionId:id,type:n%2?'user':'assistant',uuid:'id'+n,message:{content},...props})
  const lines=Array.from({length:37},(_,i)=>row(i,'hé '+i))
  lines.splice(20,0,row(40,[{type:'thinking',thinking:'privé'},{type:'tool_use',input:'x'.repeat(160000)}]))
  lines.push(row(42,'privé',{isSidechain:true}),row(43,'privé',{isMeta:true}),row(44,'privé',{sessionId:other}),
    row(45,[{type:'tool_result',content:'privé'}]),row(46,[{type:'text',text:'laatste'}]))
  await writeFile(file,lines.join('\n')+'\n')
  const first=await claudePage(file,id)
  assert.equal(first.messages.length,24)
  assert.equal(first.messages.at(-1).text,'laatste')
  await appendFile(file,row(47,'nieuw')+'\n')
  const older=await claudePage(file,id,first.cursor)
  const merged=mergePage(first,older,true)
  assert.equal(merged.messages.length,38)
  assert.equal(merged.cursor,null)
  assert.equal(merged.messages[0].text,'hé 0')
  const refreshed=mergePage(merged,await claudePage(file,id))
  assert.equal(refreshed.messages.length,39)
  assert.equal(refreshed.messages.at(-1).text,'nieuw')
  assert.doesNotMatch(JSON.stringify(refreshed),/privé/)
  await assert.rejects(claudePage(file,id,'-3'),/Ongeldige/)
})
test('busy detection uses the latest persisted lifecycle and live Claude process metadata',async t=>{
  const root=await fixture(t),file=join(root,'events.jsonl')
  const event=type=>JSON.stringify({type:'event_msg',payload:{type}})+'\n'
  await writeFile(file,event('task_complete')+event('task_started'))
  assert.equal(await codexWorking(file),true)
  await appendFile(file,event('turn_aborted'))
  assert.equal(await codexWorking(file),false)
  await mkdir(join(root,'sessions'))
  const update=status=>writeFile(join(root,'sessions','test.json'),JSON.stringify({pid:process.pid,sessionId:id,status}))
  await update('busy')
  assert.equal(await claudeWorking(id,root),true)
  assert.equal(await claudeWorking(other,root),false)
  await update('idle')
  assert.equal(await claudeWorking(id,root),false)
})
test('Claude stream forwards text only and binds the final assistant UUID',()=>{
  let live=''
  const stream=claudeStream(delta=>live+=delta)
  for(const delta of [{type:'thinking_delta',thinking:'privé'},{type:'text_delta',text:'ja'}]){
    stream.accept(JSON.stringify({type:'stream_event',event:{type:'content_block_delta',delta}}))
  }
  stream.accept(JSON.stringify({type:'assistant',uuid:'answer',message:{content:[{type:'text',text:'ja'}]}}))
  stream.accept(JSON.stringify({type:'result',result:'ja',session_id:id}))
  assert.equal(live,'ja')
  assert.equal(stream.finish().assistantId,'answer')
  assert.equal(stream.finish().final.session_id,id)
})
test('original app uses a fixed local deep link or a separate --resume argument in the session directory',()=>{
  const cwd=process.cwd()
  assert.equal(originalApp('codex',id,cwd).target,'codex://threads/'+id)
  assert.deepEqual(originalApp('claude',id,cwd).args,['--resume',id])
  assert.equal(originalApp('claude',id,cwd).cwd,cwd)
  assert.throws(()=>originalApp('codex',id+'?cmd',cwd))
})
test('transcript merges by item ID, preserves repeated questions, escapes text and never infers a block from its filename',()=>{
  const first={key:'1',id:'1',role:'user',text:'<img>'},second={...first,key:'2',id:'2'}
  const original={messages:[first,second],cursor:'older'}
  const latest={key:'3',id:'3',role:'assistant',text:'antwoord',paths:['a.ts']}
  const state=mergePage(original,{messages:[second,latest],cursor:'more'})
  assert.equal(state.messages.length,3)
  assert.equal(state.cursor,'older')
  assert.deepEqual(mergePage(state,{messages:[second,latest],cursor:'more'}).messages,state.messages)
  const doc={messages:[{session:other,provider:'codex',assistantId:'3',contextIds:['two']}],files:[{path:'a.ts',hunks:[{id:'one'},{id:'two'}]}]}
  const links=conversationLinks(doc,'codex',latest,id)
  assert.equal(links.review,undefined)
  assert.deepEqual(links.links[0],{kind:'Bestand genoemd',file:0,path:'a.ts'})
  const html=renderConversation(state,doc,'codex',id,{esc:s=>s.replaceAll('<','&lt;'),message:s=>s,icon:()=>'',name:s=>s,btn:()=>''})
  assert.doesNotMatch(html,/<img>|zonder diffkoppeling/)
  assert.match(html,/&lt;img>/)
})

test('linked session, streaming, read-only scope, file edit, jump targets and separate history work end to end',async t=>{
  const dir=await fixture(t),root=join(dir,'repo')
  await mkdir(root)
  await git(root,['init','-q'])
  const file=join(root,'file.ts')
  await writeFile(file,'const number = 1\n')
  const turns=[],requests=[]
  const invoke=async(p,path,request)=>{
    assert.equal(p,'codex')
    if(request.list)return [{id,cwd:root,label:'Test'}]
    assert.equal(request.session,id)
    if(request.open)return {opened:true}
    if(request.history)return {messages:[{key:'old',role:'user',text:'Oorspronkelijk'},...turns],cursor:null}
    requests.push(request)
    request.onDelta?.('Ant',true)
    request.onDelta?.('woord')
    if(request.edit)await writeFile(file,'const number = 2\n')
    const assistantId='m'+requests.length,turnId='t'+requests.length
    turns.push({key:turnId+'/'+assistantId,id:assistantId,turn:turnId,role:'assistant',text:'Antwoord'})
    return {answer:'Antwoord',session:id,assistantId,turnId}
  }
  const service=await start({dbPath:join(dir,'trace.sqlite'),invoke})
  t.services=[service]
  let doc=await service.api('open',{root})
  const ctx=()=>({root,branch:doc.branch,base:doc.base,revision:doc.revision,id:doc.groups[0]?.id,provider:'codex',session:id})
  const call=(route,data={})=>service.api(route,{...ctx(),...data})
  await assert.rejects(call('conversation'),/gekoppelde/)
  await call('sessions')
  doc=await call('link')
  assert.equal((await call('conversation')).messages[0].text,'Oorspronkelijk')
  assert.deepEqual(doc.messages,[])
  assert.equal((await call('openSession')).opened,true)
  await assert.rejects(call('openSession',{session:other}),/gekoppelde/)
  await assert.rejects(call('chat',{session:other,question:'x'}),/veranderd/)
  const events=[],hunk=doc.groups[0].ids[0]
  const reply=await dispatch(service,JSON.stringify({requestId:50,endpoint:'chat',data:{...ctx(),question:'Vraag',hunk}}),e=>events.push(e))
  assert.ifError(reply.error)
  doc=reply.value
  assert.deepEqual(events.map(e=>e.forRequest),[50,50])
  assert.equal(events.map(e=>e.text).join(''),'Antwoord')
  assert.equal(requests[0].edit,false)
  assert.equal(await readFile(file,'utf8'),'const number = 1\n')
  assert.equal(conversationLinks(doc,'codex',turns[0],id).links[0].id,hunk)
  doc=await call('chat',{question:'Wijzig',edit:true})
  assert.equal(await readFile(file,'utf8'),'const number = 2\n')
  assert.equal(conversationLinks(doc,'codex',turns[1],id).links[0].kind,'Na opdracht')
  assert.equal(conversationLinks(doc,'codex',turns[0],id).links.length,0)
  assert.equal(doc.messages.length,2)
  assert.equal((await call('conversation')).messages.length,3)
  assert.deepEqual(doc.approved,[])
  await rm(file)
  doc=await service.api('open',{root})
  assert.equal(doc.groups.length,0)
  doc=await call('chat',{withoutDiff:true,question:'Verder zonder diff'})
  assert.equal(doc.messages.at(-1).contextIds.length,0)
})

test('a session is locked across two Trace services and released even after failure',async t=>{
  const dir=await fixture(t),root=join(dir,'repo')
  await mkdir(root)
  await git(root,['init','-q'])
  const gate=Promise.withResolvers(),entered=Promise.withResolvers()
  const options={dbPath:join(dir,'db'),invoke:async(p,path,r)=>{
    if(r.list)return [{id,cwd:root}]
    if(r.history)return {messages:[]}
    entered.resolve()
    await gate.promise
    throw Error('Gestopt')
  }}
  const one=await start(options),two=await start(options)
  t.services=[one,two]
  const d=await one.api('open',{root})
  const data={root,base:d.base,branch:d.branch,revision:d.revision,session:id,provider:'codex',withoutDiff:true,question:'Vraag'}
  await one.api('sessions',data)
  await one.api('link',data)
  await two.api('open',{root})
  const first=one.api('chat',data)
  await entered.promise
  assert.equal((await two.api('conversation',data)).busy,true)
  await assert.rejects(two.api('chat',data),/nog bezig/)
  await assert.rejects(two.api('quality',data),/nog bezig/)
  await assert.rejects(two.api('perform',data),/nog bezig/)
  gate.resolve()
  await assert.rejects(first,/Gestopt/)
  assert.equal((await two.api('conversation',data)).busy,false)
})

test('line questions distinguish versions, validate boundaries and render safe message cards',()=>{
  const h={path:'a.cs',oldStart:9,newStart:9,lines:['-old','+next']}
  for(const [side,word] of [['old','old'],['new','next']]){
    const prompt=linePrompt(h,{side,from:9,to:9},'Waarom?')
    assert.ok(prompt.includes('"code":"9 '+word+'"'))
  }
  assert.throws(()=>linePrompt(h,{side:'new',from:9,to:10},'Waarom?'),/regel/)
  const html=chatMarkup('::browser-complete{title="Klaar"}\n[Bron](src/a.cs#L9) ![foto](img.png) <img>',s=>s.replaceAll('<','&lt;'),[{path:'src/a.cs',hunks:[{id:'one'}]}])
  assert.match(html,/conversationDiff:one/)
  assert.match(html,/previewImage/)
  assert.doesNotMatch(html,/browser-complete|<img>|\]\(/)
})

test('line threads and busy-session replies are isolated, steerable and never replay edits',async t=>{
  const dir=await fixture(t),root=join(dir,'repo')
  await mkdir(root)
  await git(root,['init','-q'])
  await writeFile(join(root,'file.cs'),Array(8).fill('//').join('\n')+'\n[Decorator]\nclass Sample {}\n')
  const gate=Promise.withResolvers(),entered=Promise.withResolvers()
  let steer,edits=0
  const invoke=async(p,path,r)=>{
    if(r.list)return [{id,cwd:root}]
    if(r.history)return {messages:[{role:'assistant',text:'Voorbeeldcontext'}]}
    if(r.session){
      if(r.edit)edits++
      throw Object.assign(Error('Bezet'),{code:'SESSION_BUSY'})
    }
    assert.equal(r.edit,false)
    assert.equal(r.analysis,true)
    if(r.onSteer){
      assert.match(r.prompt,/Voorbeeldcontext/)
      r.onSteer(async text=>{steer=text})
      entered.resolve()
      await gate.promise
    }else{
      assert.match(r.prompt,/9 \[Decorator\]/)
      assert.match(r.prompt,/eerder antwoord/)
    }
    return {answer:'Antwoord',session:other}
  }
  const service=await start({dbPath:join(dir,'db'),invoke})
  t.services=[service]
  const doc=await service.api('open',{root})
  const data={root,base:doc.base,branch:doc.branch,revision:doc.revision,session:id,provider:'codex',id:doc.groups[0].id,hunk:doc.groups[0].ids[0],question:'Waarom?',chatId:'test'}
  await service.api('sessions',data)
  await service.api('link',data)
  const chat=service.api('chat',data)
  await entered.promise
  try{
    await assert.rejects(service.api('steer',{...data,chatId:'other'}),/afgelopen/)
    await service.api('steer',{...data,question:'Geef een voorbeeld'})
    assert.match(steer,/Geef een voorbeeld/)
    const line={side:'new',from:9,to:9,history:[{q:'Vraag',a:'eerder antwoord'}]}
    const answer=await service.api('explain',{...data,line,taskId:'line'})
    assert.equal(answer.answer,'Antwoord')
  }finally{gate.resolve()}
  const after=await chat
  assert.equal(after.sessions.codex,id)
  assert.equal(after.messages.length,1)
  assert.equal(after.messages[0].local,true)
  assert.deepEqual(after.messages[0].extra,['Geef een voorbeeld'])
  await assert.rejects(service.api('chat',{...data,edit:true}),/Bezet/)
  assert.equal(edits,1)
  await assert.rejects(service.api('chatImage',{...data,path:'../outside.png'}))
})

test('file mentions are folded separately from precise block links',()=>{
  const doc={messages:[],files:['a.ts','b.ts'].map(path=>({path,hunks:[{id:'first'}]}))}
  const messages=[{key:'one',role:'assistant',paths:['a.ts','b.ts'],text:'Kort antwoord'}]
  const html=renderConversation({messages},doc,'codex','demo',{esc:s=>s,message:s=>s,icon:()=>'',name:s=>s,btn:(act,label)=>act+label})
  assert.match(html,/chat-sources.*Verwijzingen \(2\)/)
  assert.match(html,/conversationFile:1/)
  assert.doesNotMatch(html,/conversationDiff:first/)
})
