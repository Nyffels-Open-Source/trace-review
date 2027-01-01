import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,realpath,mkdir,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,parse} from 'node:path'
import {claudeSessions,codexSessions,sameDir} from '../lib/sessions.mjs'
import {filterSessions} from '../web/review.js'
import {start} from '../engine.mjs'
import {git} from '../lib/git.mjs'

const uuid=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0')

test('Windows project names with long path prefixes are matched without crossing into another checkout',()=>{
  assert.equal(sameDir('\\\\?\\C:\\Projecten\\Review','c:/projecten/review/',true),true)
  assert.equal(sameDir('C:\\project\\one','C:\\project\\one-2',true),false)
})

test('Codex requests non-archived pages for the current account and ignores other folders, duplicates and child threads',async t=>{
  const root=process.cwd(),calls=[],home=await fixture(t)
  const path=join(home,'sessions','test.jsonl')
  await mkdir(join(home,'sessions'))
  await writeFile(path,'')
  const row=(n,props={})=>({id:uuid(n),path,cwd:root,updatedAt:n,preview:'Preview '+n,...props})
  const list=await codexSessions(root,async(method,params)=>{
    calls.push(params)
    assert.equal(method,'thread/list')
    assert.equal(params.cwd,root)
    assert.equal(params.archived,false)
    assert.equal(params.currentAccountOnly,true)
    assert.equal(params.sortKey,'updated_at')
    if(!params.cursor)return {data:[row(4,{name:'  Een\n titel ',gitInfo:{branch:'fix/test'}}),row(7,{archived:true}),
      row(6,{parentThreadId:uuid(1)}),row(5,{cwd:join(root,'unrelated')}),row(10,{ephemeral:true})],nextCursor:'page2'}
    assert.equal(params.cursor,'page2')
    return {data:[row(4),row(9,{status:{type:'active'}})],nextCursor:null}
  },undefined,home)
  assert.equal(calls.length,2)
  assert.deepEqual(list.map(t=>t.label),['Preview 9','Een titel'])
  assert.equal(list[0].busy,true)
  assert.equal(list[1].date,4000)
  assert.equal(list[1].branch,'fix/test')
  assert.deepEqual(filterSessions(list,'TITEL  fix/'),[list[1]])
  assert.deepEqual(filterSessions(list,'niets'),[])
  assert.deepEqual(filterSessions(list,''),list)
})

test('only the requested session can be resumed and archived sessions cannot be restored by sending',async t=>{
  const root=process.cwd(),home=await fixture(t)
  const path=join(home,'sessions','test.jsonl')
  await mkdir(join(home,'sessions'))
  await writeFile(path,'')
  const list=await codexSessions(root,async(method,params)=>{
    assert.deepEqual(params.includedThreadIds,[uuid(8)])
    return {data:[{id:uuid(8),archived:true,cwd:root,path},{id:uuid(9),cwd:root,path}]}
  },uuid(8),home)
  assert.deepEqual(list,[])
})

async function fixture(t){
  const dir=await realpath(await mkdtemp(join(tmpdir(),'trace-sessions-')))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  return dir
}

test('Codex hides stale index entries, archive paths and missing files across projects and searches',async t=>{
  // Search also matches the project path. A checkout name containing "3" would match the missing session.
  const home=await fixture(t),cwd=join(parse(home).root,'example-project')
  const dir=join(home,'sessions','2026','12','29')
  const archive=join(home,'archived_sessions')
  await mkdir(dir,{recursive:true})
  await mkdir(archive)
  const path=join(dir,'valid.jsonl'),archived=join(archive,'archived.jsonl')
  await writeFile(path,'')
  await writeFile(archived,'')
  const row=(n,props={})=>({id:uuid(n),cwd,path,preview:'Gesprek '+n,updatedAt:n,...props})
  const data=[row(1),row(2,{path:archived}),row(3,{path:join(dir,'moved.jsonl')}),
    row(4,{archivedAt:123}),row(5,{isArchived:true}),row(6,{path:dir}),row(7,{path:null}),
    row(8,{path:join(dir,'..','..','..','..','archived_sessions','archived.jsonl')})]
  const rpc=async()=>({data})
  const list=await codexSessions(null,rpc,undefined,home)
  assert.deepEqual(list.map(r=>r.id),[uuid(1)])
  assert.equal(filterSessions(list,'Gesprek 3').length,0)
  assert.deepEqual(await codexSessions(null,rpc,uuid(2),home),[])
  assert.deepEqual(await codexSessions(null,rpc,uuid(3),home),[])
})

test('archiving a conversation while choosing it prevents linking for either provider',async t=>{
  const root=await fixture(t)
  await git(root,['init','-q'])
  const service=await start({dbPath:':memory:',invoke:async(provider,cwd,request)=>{
    assert.equal(request.list,true)
    if(request.session){
      assert.equal(request.session,uuid(1))
      return []
    }
    return [{id:uuid(1),cwd,label:'Gesprek'}]
  }})
  t.after(()=>service.close())
  const doc=await service.api('open',{root})
  for(const provider of ['codex','claude']){
    const ctx={root,base:doc.base,branch:doc.branch,revision:doc.revision,provider}
    await service.api('sessions',ctx)
    await assert.rejects(service.api('link',{...ctx,session:uuid(1)}),/gearchiveerd/)
    const view=await service.api('open',{root})
    assert.deepEqual(view.sessions,{})
    assert.deepEqual(view.messages,[])
  }
})

test('Claude titles, branch and archive status come from project metadata without returning transcript contents',async t=>{
  const dir=await fixture(t),root=join(dir,'project')
  const folder=join(dir,'projects',root.replace(/[^a-zA-Z0-9]/g,'-'))
  await mkdir(folder,{recursive:true})
  const session=async(n,...entries)=>writeFile(join(folder,uuid(n)+'.jsonl'),entries.map(e=>JSON.stringify({...e,sessionId:uuid(n)})).join('\n'))
  const ask={type:'user',cwd:root,gitBranch:'feat/ux',message:{content:[{type:'text',text:'Wat verandert er?'}]}}
  await session(1,ask,{type:'assistant',message:{content:'x'.repeat(165000)}},{type:'custom-title',customTitle:'Mijn beoordeling'})
  await session(2,ask,{type:'archive',archived:true})
  await session(3,ask,{type:'session-archive',archived:true},{type:'session-archive',archived:false})
  await session(4,{...ask,isSidechain:true})
  await session(5,{...ask,cwd:dir})
  await session(6,{type:'attachment'})
  const rows=await claudeSessions(root,null,dir)
  assert.deepEqual(rows.map(t=>t.id).sort(),[uuid(1),uuid(3)])
  assert.equal(rows.find(t=>t.id===uuid(1)).label,'Mijn beoordeling')
  assert.equal(rows.find(t=>t.id===uuid(3)).label,'Wat verandert er?')
  assert.ok(rows.every(t=>t.branch==='feat/ux'&&!t.message))
  assert.deepEqual(await claudeSessions(root,uuid(2),dir),[])
})

test('picker only links a listed session and remembers its label without starting a chat',async t=>{
  const dir=await fixture(t),root=join(dir,'repo')
  await mkdir(root)
  await git(root,['init','-q'])
  const calls=[]
  const service=await start({dbPath:':memory:',invoke:async(p,path,request)=>{
    assert.equal(request.list,true)
    calls.push(p)
    return [{id:uuid(1),label:'Betalingen'},{id:uuid(2),label:'Lopend',busy:true}]
  }})
  t.after(()=>service.close())
  const doc=await service.api('open',{root})
  const base={root:doc.root,branch:doc.branch,base:doc.base,revision:doc.revision,provider:'codex'}
  const link=(session,provider='codex')=>service.api('link',{...base,session,provider})
  await assert.rejects(link(uuid(1)),/uit de lijst/)
  await service.api('sessions',base)
  await assert.rejects(link(uuid(1),'claude'),/uit de lijst/)
  await assert.rejects(link(uuid(2)),/nog bezig/)
  assert.equal((await service.api('link',{...base,session:uuid(2),allowBusy:true})).sessions.codex,uuid(2))
  await assert.rejects(link(uuid(3)),/uit de lijst/)
  const linked=await link(uuid(1))
  assert.equal(linked.sessions.codex,uuid(1))
  assert.equal(linked.sessionLabels.codex,'Betalingen')
  assert.deepEqual((await service.api('open',{root})).sessionLabels,linked.sessionLabels)
  const reset=await link('')
  assert.equal(reset.sessions.codex,'')
  assert.equal(reset.sessionLabels.codex,'')
  assert.deepEqual(calls,['codex','codex','codex'])
})
