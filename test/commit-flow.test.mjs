import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {git} from '../lib/git.mjs'
import {start} from '../engine.mjs'
import {overview} from '../lib/branches.mjs'
import {synchronize} from '../lib/sync.mjs'

async function setup(t){
  const dir=await realpath(await mkdtemp(join(tmpdir(),'trace-flow-')))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const root=join(dir,'shop')
  await git(dir,['init','-q','-b','main','shop'])
  const run=(...args)=>git(root,args)
  await run('config','user.name','Local Test')
  await run('config','user.email','trace@example.invalid')
  await run('config','commit.gpgsign','false')
  await run('config','core.autocrlf','false')
  const put=(name,text)=>writeFile(join(root,name),text)
  const base=Array.from({length:42},(_,i)=>'line '+i+'\n').join('')
  await put('demo.txt',base)
  await run('add','demo.txt')
  await run('commit','-qm','Initial')
  const prompts=[]
  const service=await start({dbPath:':memory:',invoke:async(p,r,b)=>{
    assert.equal(b.edit,false)
    prompts.push(b.prompt)
    return {answer:'{"title":"Change one","body":"Selected lines"}'}
  }})
  t.after(()=>service.close())
  let doc
  const open=async(base='HEAD')=>doc=await service.api('open',{root,base})
  const call=(route,args={})=>service.api(route,{root,branch:doc.branch,base:doc.base,revision:doc.revision,provider:'codex',...args})
  async function decide(path,i,undo=false){
    const hunk=doc.files.find(f=>f.path===path).hunks[i].id
    const id=doc.groups.find(g=>g.ids.includes(hunk)).id
    return doc=await call('approve',{id,hunk,stage:true,undo})
  }
  return {dir,root,put,run,open,call,decide,base,prompts}
}

test('approval stages only the requested block and reopening retains pre-existing staged lines',async t=>{
  const {put,run,open,decide,base,call}=await setup(t)
  const first=base.replace('line 1\n','external\n')
  await put('demo.txt',first)
  await run('add','demo.txt')
  await put('demo.txt',first.replace('line 21','middle').replace('line 40','last'))
  await open()
  await decide('demo.txt',1)
  assert.equal(await run('show',':demo.txt'),first.replace('line 21','middle'))
  assert.equal((await call('commitView')).files[0].external,true)
  await decide('demo.txt',2)
  await decide('demo.txt',1,true)
  assert.equal(await run('show',':demo.txt'),first.replace('line 40','last'))
  await decide('demo.txt',0)
  await decide('demo.txt',0,true)
  assert.equal(await run('show',':demo.txt'),first.replace('line 40','last'))
})

test('commit preview uses only selected staged content, guards stale index and keeps excluded files staged',async t=>{
  const {put,run,open,decide,base,call,prompts}=await setup(t)
  await put('demo.txt',base.replace('line 1\n','selected\n').replace('line 40','not-in-prompt'))
  await put('new.txt','external-content\n')
  await run('add','new.txt')
  await open()
  await decide('demo.txt',0)
  const data=await call('commitView')
  assert.deepEqual(data.files.map(f=>f.external),[false,true])
  const args={paths:['demo.txt'],token:data.token,message:'Selected',confirmed:true}
  assert.equal((await call('commitSuggest',args)).title,'Change one')
  assert.match(prompts[0],/selected/)
  assert.doesNotMatch(prompts[0],/not-in-prompt|external-content/)
  await run('restore','--staged','new.txt')
  await assert.rejects(call('commitApply',args),{code:'STALE_REVIEW'})
  await run('add','new.txt')
  await call('commitApply',{...args,token:(await call('commitView')).token})
  assert.equal(await run('show','HEAD:demo.txt'),base.replace('line 1\n','selected\n'))
  assert.equal((await run('diff','--cached','--name-only')).trim(),'new.txt')
  assert.match(await run('diff'),/not-in-prompt/)
})

test('staging a new file keeps the approval visible, then undo leaves it untracked',async t=>{
  const {put,run,open,decide,call}=await setup(t)
  await put('new.txt','fresh\n')
  await open()
  const reviewed=await decide('new.txt',0)
  assert.equal(reviewed.approved.length,1)
  assert.equal((await call('commitView')).files[0].external,false)
  await put('new.txt','updated\n')
  await open()
  await decide('new.txt',0)
  assert.equal(await run('show',':new.txt'),'updated\n')
  await decide('new.txt',0,true)
  assert.equal((await run('status','--porcelain')).trim(),'?? new.txt')
})

test('sync fetches first, fast-forwards, asks before rebase and restores staged and untracked work',async t=>{
  const {root,dir,run,put}=await setup(t)
  const remote=join(dir,'remote.git'),other=join(dir,'other')
  await git(dir,['init','--bare','-b','main',remote])
  await run('remote','add','origin',remote)
  const doc={root}
  const sync=async extra=>synchronize(doc,{token:(await overview(doc)).token,confirmed:true,...extra})
  assert.equal((await sync()).result,'push')
  await git(dir,['clone',remote,other])
  async function advance(file){
    await writeFile(join(other,file),'remote\n')
    await git(other,['add',file])
    await git(other,['-c','user.name=Remote','-c','user.email=test@example.invalid','-c','commit.gpgsign=false','commit','-qm',file])
    await git(other,['push'])
  }
  await advance('remote.txt')
  assert.equal((await sync()).result,'ff')
  assert.equal((await sync()).result,'current')
  await put('local.txt','local\n')
  await run('add','local.txt')
  await run('commit','-qm','local')
  await advance('second.txt')
  const original=await run('rev-parse','HEAD')
  const ask=await sync()
  assert.equal(ask.need,'rebase')
  assert.equal(await run('rev-parse','HEAD'),original)
  await put('staged.txt','staged\n')
  await run('add','staged.txt')
  await put('untracked.txt','unsaved\n')
  const dirty=await sync()
  assert.equal(dirty.dirty,true)
  const result=await sync({strategy:dirty.need,stash:true,token:dirty.token})
  assert.equal(result.error,'')
  assert.equal(result.result,'push')
  assert.equal(await run('rev-parse','HEAD'),await run('rev-parse','origin/main'))
  assert.match(await run('status','--porcelain'),/A  staged.txt/)
  assert.equal(await readFile(join(root,'untracked.txt'),'utf8'),'unsaved\n')
  assert.equal(await run('stash','list'),'')
})

test('commit and push retains the new commit when the remote is unavailable',async t=>{
  const {run,open,decide,base,call,put,dir}=await setup(t)
  await run('remote','add','origin',join(dir,'missing.git'))
  await put('demo.txt',base+'change\n')
  await open()
  await decide('demo.txt',0)
  const {token}=await call('commitView')
  const result=await call('commitApply',{token,confirmed:true,paths:['demo.txt'],message:'Persist',push:true})
  assert.ok(result.sync.error)
  assert.equal((await run('log','-1','--format=%s')).trim(),'Persist')
})

test('conflicted sync keeps a separate recovery stash and restores it after abort',async t=>{
  const {root,dir,run,put,open,call}=await setup(t)
  const remote=join(dir,'remote.git'),other=join(dir,'other')
  await git(dir,['init','--bare','-b','main',remote])
  await run('remote','add','origin',remote)
  await run('push','-u','origin','main')
  await git(dir,['clone',remote,other])
  await writeFile(join(other,'demo.txt'),'remote\n')
  await git(other,['-c','user.name=Remote','-c','user.email=test@example.invalid','-c','commit.gpgsign=false','commit','-am','remote'])
  await git(other,['push'])
  await put('demo.txt','local\n')
  await run('commit','-am','local')
  await put('draft.txt','unpublished\n')
  await open()
  const plan=await call('gitSync',{confirmed:true,token:(await call('gitView')).token})
  assert.equal(plan.need,'rebase')
  const result=await call('gitSync',{confirmed:true,token:plan.token,stash:true,strategy:'rebase'})
  assert.ok(result.stash)
  await open()
  const state=await call('gitView')
  assert.equal(state.operation,'rebase')
  assert.equal(state.recovery.oid,result.stash)
  const body={action:'abort',token:state.token}
  const {proof}=await call('gitPreview',body)
  const reply=await call('gitApply',{...body,confirmed:true,proof})
  assert.equal(reply.error,undefined)
  await open()
  assert.equal((await call('gitView')).recovery,undefined)
  assert.equal(await readFile(join(root,'draft.txt'),'utf8'),'unpublished\n')
})

test('reapproval replaces only the earlier Trace version of a changed block',async t=>{
  const {run,open,decide,base,call,put}=await setup(t)
  await put('demo.txt',base.replace('line 1\n','first\n'))
  await open()
  await decide('demo.txt',0)
  await put('demo.txt',base.replace('line 1\n','updated\n'))
  await open()
  assert.equal((await call('commitView')).files[0].external,true)
  await decide('demo.txt',0)
  assert.equal(await run('show',':demo.txt'),base.replace('line 1\n','updated\n'))
})

test('Index review moves an approved block into the commit selection',async t=>{
  const {put,open,decide,base,call}=await setup(t)
  await put('demo.txt',base.replace('line 1\n','staged\n'))
  await open(':index')
  const after=await decide('demo.txt',0)
  assert.equal(after.files.length,0)
  const {files}=await call('commitView')
  assert.equal(files[0].external,false)
  const status=await call('gitView')
  assert.equal(status.additions,1)
  assert.equal(status.deletions,1)
})

test('leaving a reviewed file out of a commit keeps its staging reversible',async t=>{
  const {put,open,decide,base,call,run}=await setup(t)
  await put('demo.txt',base.replace('line 1\n','staged\n'))
  await put('other.txt','new\n')
  await open()
  await decide('demo.txt',0)
  await decide('other.txt',0)
  const data=await call('commitView')
  await call('commitApply',{token:data.token,paths:['other.txt'],message:'Only other',confirmed:true})
  await open()
  assert.equal((await call('commitView')).files[0].external,false)
  await decide('demo.txt',0,true)
  assert.equal(await run('diff','--cached'),'')
  assert.match(await run('diff'),/staged/)
})
