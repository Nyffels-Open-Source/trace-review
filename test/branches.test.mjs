import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {git} from '../lib/git.mjs'
import {overview,history,change,readConflict} from '../lib/branches.mjs'
import {synchronize} from '../lib/sync.mjs'
import {commitAction,commitView} from '../lib/commits.mjs'
import {start} from '../engine.mjs'

async function project(t){
  const dir=await realpath(await mkdtemp(join(tmpdir(),'trace-branches-')))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const root=join(dir,'local')
  await git(dir,['init','-q','-b','main','local'])
  const run=(...args)=>git(root,args)
  await run('config','user.name','Trace Test')
  await run('config','user.email','trace@example.invalid')
  await run('config','commit.gpgsign','false')
  const put=text=>writeFile(join(root,'file.txt'),text)
  await put('base\n')
  await run('add','file.txt')
  await run('commit','-qm','initial')
  const doc={root}
  async function apply(action,params={}){
    const body={action,...params,token:(await overview(doc)).token}
    const {proof}=await change(doc,body)
    return change(doc,{...body,confirmed:true,proof})
  }
  return {root,dir,run,put,doc,apply}
}

test('Git preview, approval and stale index checks are enforced at the engine boundary',async t=>{
  const {root,run,put}=await project(t)
  const service=await start({dbPath:':memory:'})
  t.after(()=>service.close())
  await put('edit\n')
  await run('add','file.txt')
  const {revision,branch,base}=await service.api('open',{root})
  const call=(route,args)=>service.api(route,{root,branch,base,revision,...args})
  const {token}=await call('commitView')
  const body={paths:['file.txt'],message:'reviewed',token}
  await assert.rejects(call('gitPreview',{action:'commit',...body}))
  await assert.rejects(call('commitApply',body))
  await run('restore','--staged','file.txt')
  await assert.rejects(call('commitApply',{...body,confirmed:true}))
  assert.equal((await run('log','-1','--format=%s')).trim(),'initial')
})

test('branches, parallel worktrees, staged commits, graph and local remote operations',async t=>{
  const {dir,run,put,doc,apply}=await project(t)
  await assert.rejects(change({...doc,pull:{}},{}))
  await assert.rejects(apply('worktree',{target:'../escape'}))
  await apply('create',{target:'topic'})
  await put('topic\n')
  await assert.rejects(apply('switch',{target:'refs/heads/main'}))
  const {worktree}=await apply('worktree',{target:'parallel'})
  assert.equal((await overview(doc)).worktrees.length,2)
  assert.equal((await readFile(join(worktree,'file.txt'),'utf8')).trim(),'base')
  await run('add','file.txt')
  const preview=await commitView(doc,{})
  await commitAction(doc,{},{confirmed:true,token:preview.token,paths:['file.txt'],message:'change'})
  await apply('switch',{target:'refs/heads/main'})
  await apply('merge',{target:'refs/heads/topic'})
  assert.equal((await history(doc,{}))[0].subject,'change')
  await git(dir,['init','--bare','remote.git'])
  await run('remote','add','origin',join(dir,'remote.git'))
  assert.equal((await synchronize(doc,{confirmed:true,token:(await overview(doc)).token})).result,'push')
  assert.equal((await apply('fetch')).error,undefined)
  assert.equal((await apply('pull')).error,undefined)
  assert.equal((await overview(doc)).upstream,'origin/main')
})

test('conflicts stay editable and AI only proposes text before explicit resolution',async t=>{
  const {root,run,put,doc,apply}=await project(t)
  await run('switch','-c','topic')
  await put('topic\n')
  await run('commit','-am','topic')
  await run('switch','main')
  await put('main\n')
  await run('commit','-am','main')
  const target='refs/heads/topic'
  assert.equal((await apply('rebase',{target})).operation,'rebase')
  await apply('abort')
  assert.equal((await apply('merge',{target})).operation,'merge')
  const {token,conflicts}=await overview(doc)
  assert.deepEqual(conflicts,['file.txt'])
  const path=conflicts[0]
  const {text,version}=await readConflict(doc,{path})
  const proposal=await readConflict(doc,{path,version,token,suggest:true,provider:'codex'},async(p,r,request)=>{
    assert.equal(request.edit,false)
    return {answer:JSON.stringify({text:'both\n'})}
  })
  assert.equal(await readFile(join(root,path),'utf8'),text)
  await assert.rejects(apply('resolve',{path,version,text}))
  await apply('resolve',{path,version,text:proposal.text})
  assert.equal((await overview(doc)).conflicts.length,0)
  assert.equal((await apply('continue')).error,undefined)
  assert.equal((await run('show','HEAD:file.txt')).trim(),'both')
  assert.ok((await history(doc,{})).some(r=>r.lane.includes('|')))
})

test('branch panel opens worktrees separately and requires an explicit apply after preview',async()=>{
  const {gitPanel}=await import('../web/branches.js')
  const calls=[],opened=[]
  const doc={root:'/demo',branch:'main'}
  const fields={'#git-target':{value:''},'#git-auto':null}
  const state={...doc,head:'abcdef01',token:'v',branches:[],worktrees:[doc,{root:'/other',branch:'other'}],
    staged:['one.txt'],conflicts:[],remote:'origin'}
  let html
  const panel=gitPanel({
    context:()=>({doc}),modal:{querySelector:key=>key==='#git-auto'?null:fields[key]??={},close(){}},
    open:path=>opened.push(path),reload:async()=>{},dialog:(title,body)=>{html=body},
    esc:s=>String(s??'').replaceAll('<','&lt;'),icon:()=>'',btn:(id,title)=>id+' '+title,
    run:async(route,body)=>{
      calls.push(route)
      if(route==='gitView')return state
      if(route==='gitLog')return [{lane:'* ',id:'abcdef01',date:'2027-01-01',subject:'<script>'}]
      if(route==='gitPreview')return {args:['fetch','origin'],proof:'proof'}
      assert.deepEqual(body,{action:'fetch',token:'v',proof:'proof',confirmed:true})
      return {}
    }
  })
  await panel('home')
  assert.match(html,/git:open:1/)
  await panel('open:1')
  assert.deepEqual(opened,['/other'])
  await panel('history')
  assert.match(html,/&lt;script>/)
  await panel('home')
  assert.doesNotMatch(html,/Commitbericht|git:preview:commit/)
  await panel('preview:fetch')
  assert.match(html,/git fetch origin/)
  assert.ok(!calls.includes('gitApply'))
  await panel('apply')
  assert.equal(calls.filter(x=>x==='gitApply').length,1)
})
