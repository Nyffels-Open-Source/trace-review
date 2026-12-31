import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,realpath,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {existsSync} from 'node:fs'
import {collect,git} from '../lib/git.mjs'
import {buildGroups,flat,annotate,references} from '../lib/analysis.mjs'
import {readPlan,agent} from '../lib/agents.mjs'
import {approve,store,view} from '../lib/store.mjs'
import {start,dispatch} from '../engine.mjs'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {once} from 'node:events'

async function fixture(t){
  const root=await realpath(await mkdtemp(join(tmpdir(),'trace-review-')))
  t.after(()=>rm(root,{recursive:true,force:true}))
  await git(root,['init','-q'])
  return {root,put:(n,data)=>writeFile(join(root,n),data),stage:()=>git(root,['add','--all'])}
}
test('unborn, index, unusual filenames, binary, secrets and CRLF',async t=>{
  const {root,put,stage}=await fixture(t)
  await put('Café [1].cs','class Before {}\r\n')
  await stage()
  await put('Café [1].cs','class After {}\r\n')
  await put('new.ts','export const answer = 42')
  await put('credentials.env','test-data-only')
  await put('image.ico',Buffer.from([0,5,0,9]))
  const doc=await collect(root),idx=await collect(root,':index')
  assert.equal(doc.files.length,4)
  assert.equal(doc.files[0].status,'A')
  assert.equal(idx.files[0].status,'M')
  assert.equal(idx.files[0].deletions,1)
  assert.equal(idx.files.find(f=>f.path==='new.ts').additions,1)
  assert.ok(idx.files.find(f=>f.path==='image.ico').omitted)
  assert.ok(!JSON.stringify(doc).includes('test-data-only'))
  assert.throws(()=>approve(doc,{approved:{}},[flat(doc).find(h=>h.omitted).id],false))
  await assert.rejects(collect(root,'-p'))
})
test('unrelated line offsets preserve review, content changes reopen it',async t=>{
  const {root,put,stage}=await fixture(t)
  const data=Array.from({length:48},(_,i)=>'number '+i).join('\n')+'\n'
  await put('calc.js',data);await stage()
  const changed=data.replace('number 32','discount()')
  await put('calc.js',changed)
  const doc=await collect(root,':index')
  const db=store(':memory:'),state=db.get(doc)
  approve(doc,state,flat(doc).map(h=>h.id))
  assert.equal(view(doc,state).groups[0].done,true)
  await put('calc.js','// first\n'+changed)
  const second=await collect(root,':index')
  assert.equal(flat(second).length,2)
  assert.equal(flat(second)[1].id,flat(doc)[0].id)
  assert.equal(view(second,state).approved.length,1)
  await put('calc.js',changed.replace('discount()','total()'))
  const third=await collect(root,':index')
  assert.equal(view(third,state).groups[0].changed,true)
  db.close()
})
test('incomplete AI grouping cannot hide changes, duplicate ids or invent hunks',async t=>{
  const {root,put}=await fixture(t)
  for(const name of ['invoice.ts','bill.ts','credit.ts'])await put(name,'export const total = 100;')
  const doc=await annotate(await collect(root)),chunks=flat(doc)
  const plan=readPlan('```json\n{"groups":[{"title":"Totalen","summary":"Gewijzigd","ids":[0,1,1,-1,88]}]}\n```',chunks)
  const groups=buildGroups(doc,plan)
  assert.equal(groups.length,2)
  assert.deepEqual(groups.flatMap(g=>g.ids).sort(),chunks.map(h=>h.id).sort())
  assert.throws(()=>readPlan('onbekend',chunks))
})
test('TypeScript finds callers and related tests in unchanged files',async t=>{
  const {root,put,stage}=await fixture(t)
  await put('total.ts','export function total(value: number){ return value; }\n')
  await put('credit.ts',"import {total} from './total';\nexport function credit(){return total(2);}")
  await put('total.spec.ts',"import {total} from './total';\ntotal(5);")
  await stage()
  await put('total.ts','export function total(value: number){ return value * 2; }\n')
  const chunks=flat(await annotate(await collect(root,':index')))
  const {hits}=await references(root,chunks)
  assert.ok(hits.some(h=>h.path==='credit.ts'&&h.engine==='TypeScript'&&h.context==='credit'))
  assert.ok(hits.some(h=>h.test&&h.engine==='TypeScript'))
})
test('Roslyn distinguishes equal names on unrelated classes',{skip:!existsSync('tools/bin/Release/net10.0/Semantics.dll')},async t=>{
  const {root,put,stage}=await fixture(t)
  const cs='public class Invoice {\n  public decimal Total() => 5;\n}'
  await put('Invoice.cs',cs)
  await put('Credit.cs','class Credit {\n public decimal GetTotal() => new Invoice().Total();\n}')
  await put('Other.cs','class Other {\n public int Total() => 8;\n int Read() => Total();\n}')
  await stage()
  await put('Invoice.cs',cs.replace('5','4'))
  const {hits}=await references(root,flat(await annotate(await collect(root,':index'))))
  assert.ok(hits.some(h=>h.path==='Credit.cs'&&h.engine==='Roslyn'&&h.context==='GetTotal'))
  assert.ok(!hits.some(h=>h.path==='Other.cs'&&h.engine))
})
test('desktop engine rejects unknown requests, saves decisions, flags stale diffs and refreshes after edits',async t=>{
  const {root,put}=await fixture(t)
  const path='invoice.js'
  await put(path,'export function total() { return 12 }')
  const dbdir=await mkdtemp(join(tmpdir(),'trace-data-'))
  const calls=[]
  const invoke=async(p,r,req)=>{
    calls.push(req)
    if(req.analysis)return {answer:'{"groups":[{"title":"Bedrag","summary":"Totaal","ids":[0]}]}'}
    if(req.edit){await put(path,'export function total() { return 17 }');await put('extra.ts','const newValue = 2')}
    return {answer:'Testantwoord',session:'40000000-0000-4000-8000-000000000002'}
  }
  const service=await start({dbPath:join(dbdir,'db.sqlite'),invoke})
  t.after(async()=>{service.close();await rm(dbdir,{recursive:true,force:true})})
  let id=0
  const post=async(endpoint,body={})=>{
    const requestId=++id
    const response=await dispatch(service,JSON.stringify({requestId,endpoint,data:{root,provider:'codex',...body}}))
    assert.equal(response.requestId,requestId)
    return response.error?{error:response.error}:response.value
  }
  assert.match((await post('unknown')).error,/Onbekende/)
  assert.ok((await dispatch(service,'not-json')).error)
  let d=await post('open')
  const ctx=()=>({base:d.base,revision:d.revision,branch:d.branch,id:d.groups[0].id})
  d=await post('plan',ctx())
  assert.ifError(d.error)
  assert.equal(d.groups[0].title,'Bedrag')
  d=await post('approve',ctx())
  d=await post('open')
  assert.equal(d.groups[0].done,true)
  d=await post('chat',{...ctx(),question:'Wat gebeurt hier?'})
  assert.equal(calls[1].edit,false)
  d=await post('chat',{...ctx(),question:'Pas het bedrag aan',edit:true})
  assert.equal(calls[2].session,d.sessions.codex)
  assert.equal(d.messages.at(-1).newBlocks.length,2)
  assert.equal(d.groups.find(g=>g.paths.includes(path)).done,false)
  await put(path,'// external edit')
  assert.match((await post('approve',ctx())).error,/intussen/)
  assert.match((await post('chat',{...ctx(),question:'Test'})).error,/intussen/)
  assert.equal(calls.length,3)
})
test('live Git edits including new files refresh the view and cannot approve or send stale content',async t=>{
  const {root,put,stage}=await fixture(t)
  await put('price.ts','export const price = 3\n')
  await stage()
  await put('price.ts','export const price = 4\n')
  await put('ship.ts','export const shipping = 1\n')
  const calls=[]
  const service=await start({dbPath:':memory:',invoke:async(...args)=>{calls.push(args)}})
  t.after(()=>service.close())
  const open=()=>service.api('open',{root,base:':index'})
  let doc=await open()
  const context=path=>({root,base:doc.base,branch:doc.branch,revision:doc.revision,id:doc.groups.find(g=>g.paths.includes(path)).id})
  const check=()=>service.api('check',{...context('price.ts'),background:true})
  const waitForChange=async()=>{
    for(let i=0;i<35;i++){
      if((await check()).stale)return
      await new Promise(resolve=>setTimeout(resolve,50))
    }
    assert.fail('No change observed')
  }
  doc=await service.api('approve',context('ship.ts'))
  assert.equal((await check()).stale,false)
  await put('price.ts','export const price = 5\n')
  await waitForChange()
  for(const endpoint of ['approve','chat','explain','plan']){
    const data={...context('price.ts'),provider:'codex',question:'Test',edit:true}
    const result=await dispatch(service,JSON.stringify({requestId:1,endpoint,data}))
    assert.equal(result.code,'STALE_REVIEW')
  }
  assert.equal(calls.length,0)
  doc=await open()
  assert.equal(doc.groups.find(g=>g.paths.includes('ship.ts')).done,true)
  assert.equal(doc.groups.find(g=>g.paths.includes('price.ts')).done,false)
  assert.deepEqual(doc.messages,[])
  assert.equal((await check()).stale,false)
  await put('added.ts','export const newItem = 2\n')
  await waitForChange()
  doc=await open()
  assert.ok(doc.files.some(f=>f.path==='added.ts'))
  assert.equal((await check()).stale,false)
  await put('ship.ts','export const shipping = 2\n')
  await waitForChange()
  doc=await open()
  assert.equal(doc.groups.find(g=>g.paths.includes('ship.ts')).changed,true)
  assert.deepEqual(doc.approved,[])
})
test('rejects invalid agent session IDs without launching a process',async()=>{
  await assert.rejects(agent('codex',process.cwd(),{session:'--last'}),/UUID/)
})
test('desktop IPC starts, handles concurrent requests, reopens SQLite and exits on EOF',{timeout:15000},async t=>{
  const {root,put}=await fixture(t)
  const data=await mkdtemp(join(tmpdir(),'trace-ipc-'))
  t.after(()=>rm(data,{recursive:true,force:true}))
  await put('Café.ts','export const koffie = "€ 4";')
  const bundle=process.env.TRACE_BUNDLE==='1'
  const launch=()=>{
    const runtime=join(process.cwd(),process.platform==='win32'?'dist/runtime':'dist/portable/runtime')
    const proc=spawn(bundle?join(runtime,process.platform==='win32'?'node.exe':'node'):process.execPath,
      [bundle?join(runtime,'engine.mjs'):'engine.mjs'],{windowsHide:true,env:{...process.env,TRACE_DATA:data}})
    let index=0
    const pending=new Map()
    const lines=createInterface({input:proc.stdout})
    lines.on('line',line=>{
      const response=JSON.parse(line)
      pending.get(response.requestId)(response)
      pending.delete(response.requestId)
    })
    proc.stderr.on('data',d=>process.stderr.write(d))
    const ask=(endpoint,data={})=>new Promise(resolve=>{
      pending.set(++index,resolve)
      proc.stdin.write(JSON.stringify({requestId:index,endpoint,data})+'\n')
    })
    const close=async()=>{
      const finished=once(proc,'exit')
      proc.stdin.end()
      assert.equal((await finished)[0],0)
    }
    return {ask,close}
  }
  const one=launch()
  try{
    const [opened,initial]=await Promise.all([one.ask('open',{root}),one.ask('init')])
    assert.deepEqual(initial.value.recent,[])
    assert.match((await one.ask('example')).error,/Onbekende/)
    assert.deepEqual(opened.value.messages,[])
    assert.deepEqual(opened.value.approved,[])
    assert.equal(opened.value.files[0].path,'Café.ts')
    assert.match(opened.value.files[0].hunks[0].lines[0],/€ 4/)
    const {branch,base,revision,groups}=opened.value
    const response=await one.ask('approve',{root,branch,base,revision,id:groups[0].id})
    assert.equal(response.value.groups[0].done,true)
  }finally{await one.close()}
  const two=launch()
  try{
    const recent=(await two.ask('init')).value.recent
    assert.deepEqual(recent,[{root,base:'HEAD'}])
    assert.equal((await two.ask('open',recent[0])).value.groups[0].done,true)
  }
  finally{await two.close()}
})
