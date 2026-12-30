import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,realpath,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {start} from '../engine.mjs'
import {git} from '../lib/git.mjs'
import {createRouter,restoreTabs,saveTabs,shortcut} from '../web/tabs.js'

test('ten tabs have distinct IPC identities, interleaved streaming and delayed cleanup',()=>{
  const sent=[],router=createRouter(req=>sent.push(req),()=>{})
  const tabs=Array.from({length:10},()=>({id:randomUUID(),messages:[],saving:0,receive(m){this.messages.push(m)}}))
  for(const tab of tabs)router.send(tab,{endpoint:'chat',requestId:1,data:{}})
  assert.equal(new Set(sent.map(m=>m.requestId)).size,10)
  for(const r of [...sent].reverse()){
    router.receive({command:'stream',requestId:0,forRequest:r.requestId,text:r.data.tabId})
    router.receive({requestId:r.requestId,value:r.data.tabId})
  }
  for(const tab of tabs){
    assert.equal(tab.saving,0)
    assert.equal(tab.result,'done')
    assert.deepEqual(tab.messages,[{command:'stream',requestId:0,forRequest:1,text:tab.id},{requestId:1,value:tab.id}])
  }
  router.send(tabs[0],{endpoint:'impact',requestId:2,data:{}})
  router.release(tabs[0])
  assert.equal(sent.at(-1).endpoint,'impact')
  router.receive({requestId:sent.at(-1).requestId,value:'late'})
  assert.equal(sent.at(-1).endpoint,'closeTab')
  assert.equal(tabs[0].messages.length,2)
  assert.equal(tabs[1].messages.length,2)
})

test('restore only open reviews, without storing draft contents or session details',()=>{
  const a={id:randomUUID(),root:'A',base:'HEAD',session:'session title',alias:'Invoices',dirty:true,draft:'my draft',group:'g',provider:'claude',mode:'last'}
  const b={id:randomUUID(),root:'B',base:':index',provider:'codex',path:'price.js'}
  const raw=saveTabs([b,a,{id:randomUUID()}],a)
  assert.doesNotMatch(raw,/my draft|session title/)
  const state=restoreTabs(raw)
  assert.equal(state.active,a.id)
  assert.deepEqual(state.tabs.map(t=>t.id),[b.id,a.id])
  assert.equal(state.tabs[1].mode,'last')
  assert.equal(state.tabs[0].path,'price.js')
  assert.equal(state.tabs[1].alias,'Invoices')
  assert.deepEqual(restoreTabs('invalid'),{tabs:[]})
  assert.equal(restoreTabs(JSON.stringify({tabs:[a,a,{id:'wrong'}]})).tabs.length,1)
  const key=(key,shiftKey=false)=>({ctrlKey:true,key,shiftKey})
  assert.equal(shortcut(key('t'),0,10),'new')
  assert.equal(shortcut(key('Tab'),9,10),0)
  assert.equal(shortcut(key('Tab',true),0,10),9)
  assert.equal(shortcut(key('w'),0,10),'close')
  assert.equal(shortcut({key:'1'},0,10),undefined)
})

async function setup(t,invoke){
  const dir=await realpath(await mkdtemp(join(tmpdir(),'trace-tabs-')))
  let service
  const restart=async()=>{
    service?.close()
    service=await start({dbPath:join(dir,'test.sqlite'),invoke})
  }
  await restart()
  t.after(async()=>{service.close();await rm(dir,{recursive:true,force:true})})
  async function project(name){
    await git(dir,['init','-q',name])
    const path=join(dir,name)
    await writeFile(join(path,'price.js'),'const price=10\n')
    return path
  }
  function tab(root){
    const tabId=randomUUID()
    let doc
    return async (route,b={},stream)=>{
      const result=await service.api(route,{tabId,root,branch:doc?.branch,revision:doc?.revision,id:doc?.groups[0]?.id,
        base:'HEAD',provider:'codex',...b},stream)
      if(result.groups)doc=result
      return result
    }
  }
  return {project,tab,restart}
}

test('ten Git projects stay loaded and approval or closing one never invalidates another',async t=>{
  const {project,tab}=await setup(t,()=>{throw Error('agent not needed')})
  const calls=[]
  for(let i=0;i<10;i++){
    const api=tab(await project('work'+i))
    calls.push(api)
    assert.equal((await api('open')).name,'work'+i)
  }
  for(const api of calls)assert.equal((await api('check')).stale,false)
  const result=await calls[0]('approve')
  assert.equal(result.groups[0].done,true)
  await calls[0]('closeTab')
  assert.deepEqual((await calls[9]('selection')).approved,[])
  assert.equal((await calls[1]('check')).stale,false)
})

test('same checkout shares decisions but keeps session choices across tab switches and restart',async t=>{
  const one=randomUUID(),two=randomUUID()
  const {project,tab,restart}=await setup(t,async(provider,cwd,r)=>{
    if(r.list)return [one,two].map(id=>({id,cwd,label:'Conversation '+id}))
    if(r.history)return {messages:[{text:r.session}]}
    throw Error('Unexpected request')
  })
  const root=await project('together'),a=tab(root),b=tab(root)
  for(const api of [a,b]){await api('open');await api('sessions')}
  await a('link',{session:one})
  assert.equal((await b('open')).sessions.codex,undefined)
  await b('link',{session:two})
  assert.equal((await a('open')).sessions.codex,one)
  await a('approve')
  assert.equal((await b('check')).stale,true)
  const updated=await b('open')
  assert.equal(updated.groups[0].done,true)
  assert.equal(updated.sessions.codex,two)
  await restart()
  assert.equal((await a('open')).sessionLabels.codex,'Conversation '+one)
  assert.equal((await b('open')).sessionLabels.codex,'Conversation '+two)
  await assert.rejects(a('conversation',{session:two}),/gekoppelde/)
  assert.equal((await b('conversation',{session:two})).messages[0].text,two)
  await a('closeTab')
  assert.equal((await b('selection')).sessions.codex,two)
})

test('two worktrees run concurrently, duplicate worktree is locked and stop is tab-specific',async t=>{
  const started=Promise.withResolvers(),calls=[]
  const {project,tab}=await setup(t,async(provider,root,r,signal)=>{
    const task=Promise.withResolvers()
    calls.push({signal,task,root})
    r.onDelta?.(root)
    signal.addEventListener('abort',()=>task.reject(Error('Onderbroken')),{once:true})
    if(calls.length===2)started.resolve()
    return task.promise
  })
  const root=await project('first'),a=tab(root),b=tab(await project('second')),other=tab(root)
  for(const api of [a,b,other])await api('open')
  const seen=[]
  const pending=a('chat',{question:'Read A'},text=>seen.push(text))
  const second=b('chat',{question:'Read B'},text=>seen.push(text))
  await started.promise
  assert.equal(new Set(seen).size,2)
  await assert.rejects(other('approve'),/bezig/)
  await assert.rejects(a('closeTab'),/opdracht/)
  await other('stop')
  assert.ok(calls.every(c=>!c.signal.aborted))
  const failed=assert.rejects(pending,/Onderbroken|gestopt/)
  await a('stop')
  await failed
  const live=calls.find(c=>c.root!==root)
  assert.equal(live.signal.aborted,false)
  live.task.resolve({answer:'B completed',session:randomUUID()})
  assert.equal((await second).messages.at(-1).answer,'B completed')
})
