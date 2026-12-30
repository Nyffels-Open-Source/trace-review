import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm,realpath} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {start} from '../engine.mjs'
import {git} from '../lib/git.mjs'
import {historicalTurns,assign} from '../lib/attribution.mjs'
import {fileSections} from '../web/diff.js'
import {reviewSummary} from '../web/desk.js'
import {buildTree} from '../web/tree.js'
import {filtered} from '../web/review.js'

const A='30000000-0000-4000-8000-000000000001',B='30000000-0000-4000-8000-000000000002'
const path='cost.js',original=Array.from({length:44},(_,i)=>'// line '+(i+1)).join('\n')+'\n'
const first=original.replace('// line 4\n','export const total=42\n')
const both=first.replace('// line 26\n','export const height=72\n')
async function fixture(t,provider='claude'){
  const dir=await realpath(await mkdtemp(join(tmpdir(),'trace-session-')))
  let service,doc,next
  const root=join(dir,'project'),file=join(dir,'history.jsonl')
  t.after(async()=>{service?.close();await rm(dir,{recursive:true,force:true})})
  await git(dir,['init','-q','project'])
  const put=(text,target=path)=>writeFile(join(root,target),text)
  await put(original)
  await put("import {total} from './cost.js'\nexport const charge=total+1\n",'invoice.js')
  await git(root,['add','--all'])
  const invoke=async(p,cwd,r)=>{
    if(r.list)return [A,B].map(id=>({id,cwd,label:'chat '+id,file:id===A?file:undefined}))
    assert.equal(p,provider)
    if(r.edit)await put(next)
    return {answer:'Klaar',session:r.session}
  }
  service=await start({dbPath:':memory:',invoke})
  const open=async()=>doc=await service.api('open',{root,base:':index',reviewMode:'auto',reviewProvider:provider})
  await open()
  const api=async(route,b={})=>{
    const g=doc.groups[0]
    const reply=await service.api(route,{root,branch:doc.branch,base:doc.base,revision:doc.revision,provider,id:g?.id,
      reviewMode:doc.scope.mode,reviewProvider:provider,reviewVersion:doc.scope.version,reviewToken:doc.scope.token,visibleIds:g?.ids,...b})
    if(reply.groups)doc=reply
    return reply
  }
  const link=async session=>{
    await api('sessions')
    return api('link',{session,reviewMode:'auto'})
  }
  const chat=async text=>{
    next=text
    return api('chat',{session:doc.sessions[provider],question:'Controleer dit',edit:text!==undefined,withoutDiff:true})
  }
  return {api,link,chat,put,open,root,file,select:reviewMode=>api('selection',{reviewMode})}
}
test('two sessions in one file, both layouts, guided review, visible approval and stale selection',async t=>{
  const {api,link,select,chat,open}=await fixture(t)
  const empty=await link(A)
  assert.equal(empty.scope.mode,'session')
  assert.equal(empty.files.length,0)
  const a=await chat(first)
  const one=a.files[0].hunks[0].id
  assert.equal(a.scope.last,1)
  assert.equal((await link(B)).files.length,0)
  const b=await chat(both)
  assert.equal(b.files[0].hunks.length,1)
  const two=b.files[0].hunks[0].id
  assert.notEqual(one,two)
  assert.deepEqual(b.groups.flatMap(g=>g.ids),[two])
  assert.equal(b.scope.unknown,0)
  const sections=fileSections(original.trimEnd().split('\n'),b.files[0].layout.map(h=>h.hidden?h:b.files[0].hunks[0]))
  assert.ok(sections.some(s=>s.hidden))
  assert.equal(sections.filter(s=>s.hunk).length,1)
  assert.deepEqual(reviewSummary(b).order,[0])
  assert.deepEqual(buildTree(b,[0],false).order,[0])
  await assert.rejects(api('approve',{hunk:one}),/blok|onderdeel/i)
  await assert.rejects(api('approve',{visibleIds:[]}),/zichtbare/)
  await assert.rejects(api('approve',{reviewToken:a.scope.token}),{code:'STALE_REVIEW'})
  const done=await api('approve')
  assert.deepEqual(done.approved,[two])
  assert.deepEqual(reviewSummary(done).order,[])
  assert.deepEqual(buildTree(done,filtered(done.groups,'',true),true).order,[])
  const all=await select('all')
  assert.equal(all.files[0].hunks.length,2)
  assert.deepEqual(all.approved,[two])
  assert.equal(all.groups.reduce((n,g)=>n+g.checked,0),1)
  assert.deepEqual((await select('session')).approved,[two])
  assert.deepEqual((await open()).approved,[two])
  const prior=await link(A)
  assert.deepEqual(prior.approved,[])
  assert.deepEqual(prior.groups.flatMap(g=>g.ids),[one])
  assert.ok(JSON.stringify(await api('impact')).includes('invoice.js'))
  await chat()
  assert.equal((await select('last')).files.length,0)
  assert.equal((await select('session')).files.length,1)
  assert.equal((await link('')).scope.mode,'all')
})

test('overlap between two write tasks stays separate and a selected chat context is no proof',async t=>{
  const {api,link,select,chat}=await fixture(t,'codex')
  await link(A)
  await chat(first)
  await link(B)
  const mixed=await chat(first.replace('total=42','total=78'))
  assert.equal(mixed.scope.unknown,1)
  assert.equal(mixed.files.length,0)
  assert.equal((await select('last')).files.length,0)
  const x=await select('uncertainLast')
  assert.equal(x.files[0].hunks.length,1)
  assert.equal(x.scope.uncertain,true)
  await api('chat',{session:B,edit:false,question:'Bekijk dit',hunk:x.groups[0].ids[0]})
  assert.equal((await select('session')).groups.length,0)
  assert.equal((await link(A)).groups.length,0)
  assert.equal((await select('all')).approved.length,0)
})

const user=(uuid,id=A)=>({type:'user',sessionId:id,uuid,message:{content:'Wijzig cost.js'}})
const edit=(filePath,lines)=>({type:'user',sessionId:A,message:{content:[{type:'tool_result',tool_use_id:'e'}]},
  toolUseResult:{filePath,structuredPatch:[{lines}]}})
const jsonl=records=>records.map(r=>JSON.stringify(r)+'\n').join('')
test('incomplete Claude history matches a successful edit only, detects changes and keeps older work out of last',async t=>{
  const {put,open,api,root,file,select,link}=await fixture(t)
  await put(both)
  const records=[user('first'),edit(join(root,path),['-// line 4','+export const total=42']),user('read')]
  await writeFile(file,'invalid-json\n'+jsonl(records))
  await open()
  const mine=await link(A)
  assert.equal(mine.scope.partial,true)
  assert.equal(mine.scope.mine,1)
  assert.equal(mine.scope.unknown,1)
  assert.equal(mine.scope.last,0)
  assert.match(mine.files[0].hunks[0].lines.join('\n'),/total=42/)
  assert.match((await select('uncertainSession')).files[0].hunks[0].lines.join('\n'),/height=72/)
  await select('last')
  await writeFile(file,jsonl([...records,user('more'),edit(join(root,path),['-// line 26','+export const height=72'])]))
  assert.equal((await api('check')).stale,true)
  await assert.rejects(api('approve'),{code:'STALE_REVIEW'})
  const last=await select('last')
  assert.equal(last.scope.mine,2)
  assert.equal(last.scope.last,1)
  assert.equal(last.scope.partial,false)
  assert.match(last.files[0].hunks[0].lines.join('\n'),/height=72/)
  assert.deepEqual((await api('approve')).approved,[last.groups[0].ids[0]])
  assert.equal((await select('session')).approved.length,1)
})

test('one functional group spanning Codex turns can be reviewed and staged in parts',async t=>{
  const {put,open,api,file,select,link}=await fixture(t,'codex')
  const mark=n=>'// revised '+n
  await put(original.replace('// line 4\n',mark(4)+'\n').replace('// line 26\n',mark(26)+'\n'))
  const edits=n=>[{type:'task_started',turn_id:'t'+n},{type:'user_message',message:path},
    {type:'patch_apply_end',success:true,changes:{[path]:{type:'update',unified_diff:'@@ -'+n+' +'+n+' @@\n-// line '+n+'\n+'+mark(n)+'\n'}}}]
  await writeFile(file,jsonl([...edits(4),...edits(26)].map(payload=>({type:'event_msg',payload}))))
  await open()
  const all=await link(A)
  assert.equal(all.groups.length,1)
  assert.equal(all.groups[0].ids.length,2)
  const last=await select('last')
  assert.equal(last.groups.length,1)
  assert.equal(last.groups[0].partial,true)
  assert.deepEqual(last.groups[0].ids,[all.groups[0].ids[1]])
  assert.equal(last.groups[0].add,1)
  assert.equal(last.groups[0].del,1)
  await assert.rejects(api('approve',{id:all.groups[0].id,visibleIds:all.groups[0].ids}),/onderdeel/)
  await api('approve')
  const whole=await select('session')
  assert.equal(whole.groups[0].checked,1)
  assert.equal(whole.groups[0].done,false)
  await api('approve')
  await select('last')
  const preview=JSON.stringify(await api('preview',{action:'stage'}))
  assert.match(preview,/revised 26/)
  assert.doesNotMatch(preview,/revised 4/)
  await api('approve',{undo:true})
  const again=await select('all')
  assert.deepEqual(again.approved,[all.groups[0].ids[0]])
})

test('Codex patches, duplicate identical changes, failed calls, and mention-only prompts',()=>{
  const changes={[path]:{type:'update',unified_diff:'@@ -4 +4 @@\n-abc\n+xyz\n'}}
  const root=process.cwd(),h={id:'a',path,lines:[' something','-abc','+xyz']}
  const records=[{type:'task_started',turn_id:'t'},{type:'user_message',message:path},{type:'patch_apply_end',success:false,changes}]
  const match=(r,hunks=[h])=>assign({files:[{path,hunks}]},[],historicalTurns(r,'codex',A,root),'codex',A)
  assert.equal(match(records).mine.size,0)
  const success=[...records,{type:'patch_apply_end',success:true,changes}]
  assert.equal(match(success).last.size,1)
  assert.equal(match(success,[h,{...h,id:'b'}]).unknown.size,2)
  assert.equal(match([...success,{type:'task_started',turn_id:'next'}]).last.size,0)
  const rpc={type:'fileChange',status:'completed',changes:[{path,diff:changes[path].unified_diff}]}
  assert.equal(match([...records,rpc]).mine.size,1)
  const call={type:'custom_tool_call',name:'apply_patch',call_id:'1',input:'*** Begin Patch\n*** Update File: cost.js\n@@\n-abc\n+xyz\n*** End Patch'}
  assert.equal(match([...records,call]).mine.size,0)
  assert.equal(match([...records,call,{type:'custom_tool_call_output',call_id:'1',output:'Success. Updated the following files:\nM cost.js'}]).mine.size,1)
})
