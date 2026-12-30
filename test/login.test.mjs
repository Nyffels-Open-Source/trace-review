import {test} from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {homedir,tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdir,mkdtemp,realpath,rm,writeFile} from 'node:fs/promises'
import {signInClaude} from '../lib/login.mjs'
import {claudeFailure} from '../lib/agents.mjs'
import {git} from '../lib/git.mjs'
import {start,dispatch} from '../engine.mjs'

const cli=join(homedir(),'.local','bin','claude.exe')
function fake(codes){
  const calls=[]
  function launch(file,args,options){
    calls.push({file,args,options})
    const child=new EventEmitter()
    child.exitCode=null
    const code=codes.shift()
    child.kill=()=>child.emit('close',null)
    child.stdin={on(){},end:()=>child.kill()}
    if(code!==undefined)queueMicrotask(()=>code instanceof Error?child.emit('error',code):child.emit('close',code))
    return child
  }
  return {calls,launch}
}

test('re-login only runs the fixed Claude commands outside the repository and discards both output streams',async()=>{
  const {calls,launch}=fake([0,0])
  await signInClaude(cli,new AbortController().signal,false,launch)
  assert.deepEqual(calls.map(c=>c.args),[['auth','login'],['auth','status']])
  for(const c of calls){
    assert.equal(c.file,cli)
    assert.equal(c.options.cwd,homedir())
    assert.equal(c.options.windowsHide,true)
    assert.deepEqual(c.options.stdio,['pipe','ignore','ignore'])
  }
})

test('login cancellation, errors and failed verification never report success or forward login output',async()=>{
  for(const [codes,expected] of [[[1],/niet gelukt/],[[0,1],/niet bevestigen/],[[Error('raw-login-details')],/niet gelukt/]]){
    const {launch}=fake(codes)
    await assert.rejects(signInClaude(cli,new AbortController().signal,false,launch),e=>expected.test(e.message)&&!e.message.includes('raw-login-details'))
  }
  const {calls,launch}=fake([])
  const ctl=new AbortController()
  const pending=signInClaude(cli,ctl.signal,false,launch)
  ctl.abort()
  await assert.rejects(pending,/geannuleerd/)
  assert.equal(calls.length,1)
  await assert.rejects(signInClaude(cli,AbortSignal.abort(new DOMException('timeout','TimeoutError')),false,launch),/verlopen/)
  assert.equal(calls.length,1)
  await assert.rejects(signInClaude(null,ctl.signal,false,launch),/niet geïnstalleerd/)
})

test('manual fallback launches the official window, never accepts a project or a login code',{skip:process.platform!=='win32'},async()=>{
  const {calls,launch}=fake([0,0])
  await signInClaude(cli,new AbortController().signal,true,launch)
  assert.equal(calls[0].options.env.TRACE_CLAUDE,cli)
  assert.match(calls[0].args.at(-1),/Start-Process .*'auth','login'/)
  assert.ok(!calls[0].args.at(-1).includes(cli))
  assert.deepEqual(calls[1].args,['auth','status'])
})

test('login only starts by user request, blocks concurrent attempts and can be cancelled in its own window',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'trace-sign-in-'))
  let count=0
  const opts={dbPath:join(dir,'reviews.sqlite'),invoke:()=>assert.fail('never send a prompt'),login:async(signal,terminal)=>{
    count++
    if(terminal)return
    await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}))
  }}
  const one=await start(opts),two=await start(opts)
  t.after(async()=>{one.close();two.close();await rm(dir,{recursive:true,force:true})})
  const data={provider:'claude',confirmed:true}
  await assert.rejects(one.api('claudeLogin',{provider:'claude'}),/Opnieuw inloggen/)
  await assert.rejects(one.api('claudeLogin',{provider:'codex',confirmed:true}),/Claude Code/)
  assert.equal(count,0)
  const pending=one.api('claudeLogin',data)
  await assert.rejects(one.api('claudeLogin',data),/loopt al/)
  await assert.rejects(two.api('claudeLogin',data),/loopt al/)
  await assert.rejects(two.api('chat',{...data,root:dir}),/aanmelding/)
  await one.api('cancelClaudeLogin',data)
  await assert.rejects(pending,/geannuleerd/)
  assert.deepEqual(await two.api('claudeLogin',{...data,terminal:true}),{signedIn:true})
  assert.equal(count,2)
})

test('an expired Claude login is actionable through IPC and retains the linked conversation without replaying edits',async t=>{
  const dir=await realpath(await mkdtemp(join(tmpdir(),'trace-login-chat-')))
  const root=join(dir,'repo'),session='40000000-0000-4000-8000-000000000001'
  await mkdir(root)
  await git(root,['init','-q'])
  await writeFile(join(root,'file.js'),'const amount=2\n')
  let turns=0,logins=0
  const service=await start({dbPath:':memory:',login:async()=>{logins++},invoke:async(p,path,r)=>{
    if(r.list)return [{id:session,cwd:root,label:'Example'}]
    turns++
    throw claudeFailure({result:'Failed to authenticate: OAuth session expired raw-login-details'})
  }})
  t.after(async()=>{service.close();await rm(dir,{recursive:true,force:true})})
  const d=await service.api('open',{root})
  const args={root,base:d.base,revision:d.revision,branch:d.branch,id:d.groups[0].id,provider:'claude'}
  await service.api('sessions',args)
  await service.api('link',{...args,session})
  const failure=await dispatch(service,JSON.stringify({requestId:1,endpoint:'chat',data:{...args,session,question:'Pas het bedrag aan.',edit:true}}))
  assert.equal(failure.code,'CLAUDE_AUTH_REQUIRED')
  assert.doesNotMatch(JSON.stringify(failure),/raw-login-details/)
  assert.equal(logins,0)
  assert.deepEqual(await service.api('claudeLogin',{...args,confirmed:true}),{signedIn:true})
  const after=await service.api('open',{root})
  assert.equal(after.sessions.claude,session)
  assert.equal(after.revision,d.revision)
  assert.deepEqual(after.messages,[])
  assert.deepEqual(after.approved,[])
  assert.equal(logins,1)
  assert.equal(turns,1)
  assert.equal(claudeFailure({result:'rate limit'}).code,undefined)
})
