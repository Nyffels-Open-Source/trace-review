import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,realpath,mkdir,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {git} from '../lib/git.mjs'
import {store} from '../lib/store.mjs'
import {launcher} from '../lib/launcher.mjs'
import {discover,validateProfile} from '../lib/launch-profile.mjs'

async function listen(){
  const server=createServer((req,res)=>res.end('external-demo'))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  return {server,url:'http://127.0.0.1:'+server.address().port}
}
async function fixture(t){
  const root=await realpath(await mkdtemp(join(tmpdir(),'trace-run-')))
  await git(root,['init','-q'])
  const storage=store(':memory:')
  const manager=launcher(storage,null,5500)
  t.after(async()=>{await manager.close();storage.close();await rm(root,{recursive:true,force:true,maxRetries:8,retryDelay:100})})
  const doc={root,revision:'a'}
  const call=(action,b={})=>manager.request(doc,{action,...b})
  const save=async services=>{
    const {stamp,previous}=await call('inspect')
    const data={services,stamp,previous}
    const {token}=await call('preview',data)
    await call('save',{...data,token,confirmed:true})
    return {token,confirmed:true}
  }
  return {root,doc,manager,call,save,storage}
}

test('discovery and validation do not execute project code or extract credentials',async t=>{
  const {root,manager,doc}=await fixture(t)
  await mkdir(join(root,'Properties'))
  await writeFile(join(root,'Properties','launchSettings.json'),JSON.stringify({profiles:{Api:{commandName:'Project',applicationUrl:'http://localhost:5042',environmentVariables:{TOKEN:'private-example'}}}}))
  await writeFile(join(root,'Api.csproj'),'<Project Sdk="Microsoft.NET.Sdk.Web"/>')
  await writeFile(join(root,'package.json'),JSON.stringify({scripts:{dev:'ng serve --port 4910',start:'token=private-example'}}))
  await writeFile(join(root,'compose.yml'),'services:\n  cache:\n    image: redis\n')
  const result=await discover(root)
  assert.equal(result.options.length,4)
  assert.doesNotMatch(JSON.stringify(result),/private-example/)
  assert.equal((await validateProfile(root,result.services)).order[0].name,'Api')
  assert.equal(result.services.find(s=>s.cmd==='npm run dev').url,'http://localhost:4910')
  for(const bad of [{url:'http://remote:1234'},{dir:'../'},{cmd:'npm run dev; exit'},{env:'TOKEN=private-example'},{depends:'cycle'}]){
    await assert.rejects(validateProfile(root,[{name:'cycle',cmd:'npm run dev',...bad}]))
  }
  await assert.rejects(manager.request({...doc,pull:{}},{action:'inspect'}),/alleen-lezen/)
})

test('starts missing services, detects external identity, conflicts and changed scripts, isolates worktrees',async t=>{
  const {root,doc,manager,call,save,storage}=await fixture(t)
  const external=await listen()
  t.after(()=>external.server.close())
  const {server,url}=await listen()
  await new Promise(resolve=>server.close(resolve))
  await writeFile(join(root,'server.js'),"console.log('password=hidden');console.log('started');require('http').createServer((q,s)=>s.end('trace-demo')).listen(+process.env.PORT,'127.0.0.1')")
  const services=[{name:'Web',cmd:'node server.js',url,env:'PORT='+new URL(url).port,depends:'Api',check:'trace-demo'},
    {name:'Api',cmd:'external',url:external.url,check:'external-demo'}]
  const data=await save(services)
  await assert.rejects(call('start',{...data,confirmed:false}))
  assert.deepEqual((await call('status')).services.map(s=>s.status),['external','off'])
  const reply=await call('start',data)
  assert.equal(reply.services[1].status,'ready',JSON.stringify(reply))
  assert.equal((await call('start',data)).services[1].managed,true)
  const {logs}=await call('logs',{name:'Web'})
  assert.match(logs,/started/)
  assert.doesNotMatch(logs,/hidden/)
  const another=join(root,'second')
  await mkdir(another)
  await git(another,['init','-q'])
  assert.deepEqual((await manager.request({root:another},{action:'status'})).services,[])
  assert.equal((await launcher(storage).request(doc,{action:'status'})).token,data.token)
  const stopped=await call('stop',data)
  assert.deepEqual(stopped.services.map(s=>s.status),['external','off'])
  assert.equal(external.server.listening,true)
  await writeFile(join(root,'server.js'),'process.exit(1)')
  await assert.rejects(call('start',data),/Startconfiguratie/)
  const conflict=await save([{name:'Other',cmd:'node server.js',url:external.url}])
  assert.equal((await call('start',conflict)).services[0].status,'conflict')
  const crash=await save([{name:'Crash',cmd:'node server.js'}])
  assert.equal((await call('start',crash)).services[0].status,'failed')
  assert.equal(external.server.listening,true)
})


test('two tabs share the same service, a linked worktree cannot stop it and shutdown closes it',async t=>{
  const {start}=await import('../engine.mjs')
  const dir=await realpath(await mkdtemp(join(tmpdir(),'trace-linked-')))
  const root=join(dir,'shop'),other=join(dir,'copy')
  await git(dir,['init','-q','-b','main','shop'])
  await git(root,['worktree','add','--orphan','-b','parallel',other])
  const {server,url}=await listen()
  await new Promise(resolve=>server.close(resolve))
  await writeFile(join(root,'server.js'),"require('http').createServer((q,s)=>s.end(q.url)).listen(+process.env.PORT,'127.0.0.1')")
  const service=await start({dbPath:join(dir,'review.sqlite')})
  let closed=false
  t.after(async()=>{if(!closed)await service.close();await rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:100})})
  const tab=async(root,number)=>{
    const tabId=String(number).repeat(36)
    const {branch,base,revision}=await service.api('open',{root,tabId})
    return (action,extra={})=>service.api('project',{root,tabId,branch,base,revision,action,...extra})
  }
  const one=await tab(root,1),two=await tab(root,2),three=await tab(other,3)
  const {stamp}=await one('inspect')
  const config={stamp,services:[{name:'Web',cmd:'node server.js',env:'PORT='+new URL(url).port,url,path:'/health',check:'/health'}]}
  const approval=await one('preview',config)
  const data={...approval,confirmed:true}
  await one('save',{...config,...data})
  const first=one('start',data)
  await assert.rejects(two('start',data),/projectactie/)
  assert.equal((await first).services[0].status,'ready')
  assert.equal((await two('status')).services[0].managed,true)
  assert.deepEqual((await three('status')).services,[])
  await assert.rejects(three('stop',data),/Startconfiguratie/)
  assert.equal((await two('restart',data)).services[0].status,'ready')
  await service.close()
  closed=true
  await assert.rejects(fetch(url,{signal:AbortSignal.timeout(1000)}))
})

test('a process that never binds its approved port times out and releases the tree',async t=>{
  const {root,doc,storage,save}=await fixture(t)
  const {server,url}=await listen()
  await new Promise(resolve=>server.close(resolve))
  await writeFile(join(root,'idle.js'),'setInterval(()=>{},1000)')
  const data=await save([{name:'Idle',cmd:'node idle.js',url}])
  const short=launcher(storage,null,350)
  try{
    const [row]=(await short.request(doc,{action:'start',...data})).services
    assert.match(row.error,/tijdslimiet/)
    assert.equal(row.managed,false)
  }finally{await short.close()}
})

test('AI troubleshooting receives diagnostics only and cannot execute or approve anything',async t=>{
  const {root,doc,storage,save}=await fixture(t)
  await writeFile(join(root,'bad.js'),"console.log('EADDRINUSE user-value');console.log('API_KEY=private-example');process.exit(1)")
  const data=await save([{name:'Web',cmd:'node bad.js'}])
  let request
  const p=launcher(storage,async(provider,cwd,r)=>{request=r;return {answer:'Check the port'}})
  try{
    await p.request(doc,{action:'start',...data})
    const advice={action:'advice',provider:'codex',name:'Web'}
    await assert.rejects(p.request(doc,advice))
    const result=await p.request(doc,{...advice,confirmed:true})
    assert.equal(result.answer,'Check the port')
    assert.equal(request.edit,false)
    assert.equal(request.analysis,true)
    assert.match(request.prompt,/EADDRINUSE/)
    assert.doesNotMatch(request.prompt,/user-value|private-example/)
    assert.equal((await p.request(doc,{action:'status'})).services[0].managed,false)
  }finally{await p.close()}
})

test('automatic setup uses a read-only agent once, keeps detected commands and waits for trust',async t=>{
  const {root,doc,storage}=await fixture(t)
  await writeFile(join(root,'server.js'),"require('http').createServer((q,s)=>s.end('ok')).listen(+process.env.PORT,'127.0.0.1')")
  const {server,url}=await listen()
  await new Promise(resolve=>server.close(resolve))
  let calls=0
  const p=launcher(storage,async(provider,cwd,r)=>{
    calls++
    assert.equal(r.edit,false)
    assert.equal(r.analysis,true)
    assert.equal(provider,'codex')
    return {answer:JSON.stringify({services:[{id:0,name:'Frontend',cmd:'node unrelated.js',url,env:'PORT='+new URL(url).port}]})}
  },10000)
  const call=(action,b={})=>p.request(doc,{action,...b})
  try{
    const options={provider:'codex'}
    const [plan,duplicate]=await Promise.all([call('prepare',options),call('prepare',options)])
    assert.equal(plan.ai,true)
    assert.equal(plan.token,duplicate.token)
    assert.equal(plan.services[0].cmd,'node server.js')
    assert.deepEqual(plan.order,['Frontend'])
    assert.equal((await call('status')).services.length,0)
    await assert.rejects(call('save',plan))
    const {token}=await call('save',{...plan,confirmed:true})
    const data={token,confirmed:true}
    assert.equal((await call('start',data)).services[0].status,'ready')
    await call('stop',data)
    assert.equal((await call('start',data)).services[0].status,'ready')
    assert.equal(calls,1)
  }finally{await p.close()}
})

test('automatic setup falls back to local detection when the model returns invalid ids',async t=>{
  const {root,doc,storage}=await fixture(t)
  await writeFile(join(root,'package.json'),JSON.stringify({scripts:{dev:'vite'}}))
  const p=launcher(storage,async()=>({answer:'{"services":[{"id":999}]}'}))
  const plan=await p.request(doc,{action:'prepare',provider:'claude'})
  assert.equal(plan.ai,false)
  assert.equal(plan.services[0].cmd,'npm run dev')
  assert.equal(storage.launchProfile(root),undefined)
  await p.close()
})
