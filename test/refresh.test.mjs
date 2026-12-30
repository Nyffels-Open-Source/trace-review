import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {changeMonitor} from '../lib/changes.mjs'
import {createRefresh,selectionAfterRefresh,recoverableDraft} from '../web/refresh.js'
import {draftId} from '../web/review.js'

test('idle ticks reuse a verified diff, saves and periodic or foreground checks read Git again',async()=>{
  let time=0,reads=0,revision='a',during=false,save,closed=0
  const doc={root:'repo',base:'HEAD',revision}
  const watcher=new EventEmitter()
  watcher.close=()=>closed++
  const monitor=changeMonitor({
    observe:(path,opts,notify)=>{assert.equal(opts.recursive,true);save=notify;return watcher},
    now:()=>time,
    read:async()=>{reads++;if(during)save();return {revision}}
  })
  monitor.follow(doc.root)
  assert.equal(await monitor.stale(doc,true),false)
  for(let i=0;i<10;i++)assert.equal(await monitor.stale(doc,true),false)
  assert.equal(reads,1)
  await monitor.stale(doc,false)
  time=31000
  await monitor.stale(doc,true)
  assert.equal(reads,3)
  save()
  during=true
  await monitor.stale(doc,true)
  during=false
  revision='b'
  assert.equal(await monitor.stale(doc,true),true)
  assert.equal(reads,5)
  watcher.emit('error',Error('watch lost'))
  assert.equal(closed,1)
  assert.equal(await monitor.stale(doc,true),true)
  assert.equal(reads,6)
  monitor.follow('another')
  monitor.close()
  assert.equal(closed,2)
})

test('unsupported filesystems still discover changes through polling',async()=>{
  let revision='a'
  const doc={root:'repo',revision}
  const monitor=changeMonitor({observe:()=>{throw Error('unsupported')},read:async()=>({revision})})
  monitor.follow(doc.root)
  assert.equal(await monitor.stale(doc,true),false)
  revision='b'
  assert.equal(await monitor.stale(doc,true),true)
  monitor.close()
})

function harness(){
  const env={doc:{revision:'a'},paused:false,changed:false,checks:[],updates:[],errors:[],fresh:0}
  const refresh=createRefresh({
    current:()=>env.doc,paused:()=>env.paused,
    check:async background=>{env.checks.push(background);return env.changed},
    reload:async(doc,interrupted)=>{
      assert.equal(doc,env.doc)
      if(env.failure)throw env.failure
      env.updates.push(interrupted)
      env.doc={revision:'b'}
    },
    failed:error=>env.errors.push(error),
    fresh:()=>env.fresh++
  })
  return Object.assign(env,refresh)
}

test('updates visible reviews only on change and never overlaps or replaces another project',async()=>{
  const env=harness()
  await env.poll()
  assert.deepEqual(env.checks,[true])
  assert.equal(env.fresh,1)
  assert.deepEqual(env.updates,[])
  const pending=Promise.withResolvers()
  env.changed=pending.promise
  const first=env.poll(true)
  await env.poll()
  assert.deepEqual(env.checks,[true,false])
  env.doc={revision:'elsewhere'}
  pending.resolve(true)
  await first
  assert.deepEqual(env.updates,[])
  env.changed=true
  await env.poll()
  assert.deepEqual(env.updates,[false])
})

test('waits for confirmations and jobs including those started during a check',async()=>{
  const env=harness()
  env.changed=true
  const poll=env.poll()
  env.paused=true
  await poll
  await env.poll()
  assert.deepEqual(env.updates,[])
  env.paused=false
  await env.poll()
  assert.deepEqual(env.checks,[true,false])
  assert.deepEqual(env.updates,[false])
})

test('rejected actions refresh even during an older probe, and retry only the read on failure',async()=>{
  const env=harness()
  const pending=Promise.withResolvers()
  env.changed=pending.promise
  const check=env.poll()
  await env.reject()
  pending.resolve(false)
  env.failure=Error('Git unavailable')
  await check
  assert.deepEqual(env.errors,[env.failure])
  assert.deepEqual(env.updates,[])
  env.failure=null
  await env.poll()
  assert.deepEqual(env.updates,[true])
  assert.equal(env.checks.length,1)
  const blocked=harness()
  blocked.paused=true
  await blocked.reject()
  assert.deepEqual(blocked.updates,[])
  blocked.paused=false
  await blocked.poll()
  assert.deepEqual(blocked.updates,[true])
  assert.deepEqual(blocked.checks,[])
})

test('keeps the active review block or the same function and file inside the current filter',()=>{
  const group=(id,title,paths,ids)=>({id,title,paths,ids})
  const previous=group('old','total',['sum.ts','test.ts'],['one','two'])
  const groups=[group('other','total',['other.ts'],['a']),group('f','fee',['sum.ts'],['b']),
    group('g','total',['sum.ts'],['c']),group('h','checks',['test.ts'],['two']),previous]
  const find=(indices,block)=>selectionAfterRefresh(groups,indices,previous,'sum.ts',block)
  assert.equal(find([0,1,2,3,4]),4)
  assert.equal(find([0,1,2,3],'two'),3)
  assert.equal(find([0,1,2,3]),2)
  assert.equal(find([0,1]),1)
  assert.equal(find([0]),undefined)
  assert.equal(find([]),undefined)
})

test('orphaned text can be restored explicitly only inside the same repo, session and agent',()=>{
  const group={id:'old',ids:['part']}
  const doc={root:'repo',branch:'main',base:'HEAD',sessions:{codex:'a'},groups:[group]}
  const key=draftId(doc,'codex',group,{id:'part'})
  const text='Waarom verandert dit?'
  const drafts=new Map([[key,text]])
  assert.equal(recoverableDraft(drafts,doc,'codex'),undefined)
  doc.groups=[]
  assert.deepEqual(recoverableDraft(drafts,doc,'codex'),{key,text})
  assert.equal(recoverableDraft(drafts,doc,'claude'),undefined)
  for(const other of [{root:'b'},{branch:'fix'},{base:':index'},{sessions:{codex:'b'}}]){
    assert.equal(recoverableDraft(drafts,{...doc,...other},'codex'),undefined)
  }
  assert.equal(drafts.size,1)
})
