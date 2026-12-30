import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtemp,mkdir,writeFile,rm,realpath} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {git} from '../lib/git.mjs'
import {start} from '../engine.mjs'
import {localProjects,sessionProjects,containsDir} from '../lib/projects.mjs'
import {codexSessions,claudeSessions} from '../lib/sessions.mjs'
import {claudeDesktopRoots} from '../lib/claude-archive.mjs'
import {projectList} from '../web/sessions.js'

const uuid=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0')
const parent=join(tmpdir(),'ExampleWorkspace'),repo=join(parent,'Application'),other=parent+'-old'
const labels=[{id:'one',name:'Ander',rootPaths:[other]},{id:'two',name:'ExampleWorkspace',rootPaths:[parent]}]
const row=(n,cwd)=>({id:uuid(n),cwd,label:'Gesprek '+n,branch:'fix/'+n,date:n})
async function fixture(t){
  const dir=await realpath(await mkdtemp(join(tmpdir(),'trace-projects-')))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  return dir
}

test('desktop project preferences are optional, read-only and ordered like the sidebar',async t=>{
  const dir=await fixture(t)
  assert.deepEqual(localProjects(dir),[])
  const db=new DatabaseSync(join(dir,'.codex-global-state.sqlite'))
  db.exec('CREATE TABLE settings(key TEXT, value TEXT)')
  const add=db.prepare('INSERT INTO settings VALUES(?,?)')
  add.run('local-projects',JSON.stringify({one:labels[0],two:labels[1]}))
  add.run('project-order','["two","one"]')
  db.close()
  assert.deepEqual(localProjects(dir),[labels[1],labels[0]])
})

test('Codex requests all folders, only current account and active main conversations, across pages',async t=>{
  const home=await fixture(t)
  const path=join(home,'sessions','test.jsonl')
  await mkdir(join(home,'sessions'))
  await writeFile(path,'')
  const rows=await codexSessions(null,async(method,p)=>{
    assert.equal(method,'thread/list')
    assert.ok(!('cwd' in p))
    assert.equal(p.currentAccountOnly,true)
    assert.equal(p.archived,false)
    const r=(n,props={})=>({...row(n,parent),path,preview:'T'+n,updatedAt:n,...props})
    return p.cursor?{data:[r(7,{cwd:other}),r(1)]}:{nextCursor:'two',data:[
      r(1),r(2,{attachedToThreadId:uuid(1)}),r(3,{parentThreadId:uuid(1)}),r(4,{archived:true}),
      r(5,{source:{subAgent:{}}}),r(6,{ephemeral:true}),r(8,{cwd:undefined})
    ]}
  },undefined,home)
  assert.deepEqual(rows.map(r=>r.id),[uuid(7),uuid(1)])
  const groups=sessionProjects(repo,rows,labels,'codex')
  assert.deepEqual(groups.map(g=>g.name),['Ander','ExampleWorkspace'])
  assert.equal(groups[1].current,true)
  assert.equal(groups[1].sessions[0].external,false)
  assert.equal(groups[0].sessions[0].external,true)
})

test('Claude lists local projects, ignores archives and sidechains, and rejects duplicate UUIDs',async t=>{
  const home=await fixture(t)
  const write=async(n,cwd,extra={})=>{
    const folder=join(home,'projects',cwd.replace(/[^a-zA-Z0-9]/g,'-'))
    await mkdir(folder,{recursive:true})
    await writeFile(join(folder,uuid(n)+'.jsonl'),JSON.stringify({
      type:'user',sessionId:uuid(n),message:{content:'Test '+n},cwd,...extra
    }))
  }
  assert.deepEqual(await claudeSessions(null,null,home),[])
  await write(1,parent)
  await write(2,other)
  await write(3,parent,{isArchived:true})
  await write(4,other,{isSidechain:true})
  await write(5,parent)
  await write(5,other)
  const list=await claudeSessions(null,null,home)
  assert.deepEqual(list.map(r=>r.id).sort(),[uuid(1),uuid(2)])
  assert.deepEqual(await claudeSessions(null,uuid(5),home),[])
  const groups=sessionProjects(repo,list,[...labels,{id:'three',name:'Leeg',rootPaths:[other+'2']}],'claude')
  assert.equal(groups.length,2)
  assert.equal(groups[1].current,true)
  assert.equal(groups[1].sessions[0].cwd,parent)
  assert.equal(groups[1].sessions[0].external,false)
})

test('Desktop archive maps local IDs to CLI sessions across account folders and follows unarchiving',async t=>{
  const home=await fixture(t),cfg=join(home,'.claude')
  const msix=join(home,'AppData','Local','Claude-Data','claude_example','claude-code-sessions')
  const desktop=join(home,'AppData','Roaming','Claude','claude-code-sessions')
  const first=join(msix,uuid(100),uuid(101)),second=join(desktop,uuid(200),uuid(201))
  const index=join(first,'archived-sessions.idx')
  await Promise.all([first,second].map(dir=>mkdir(dir,{recursive:true})))
  const write=async(n,cwd)=>{
    const folder=join(cfg,'projects',cwd.replace(/[^a-zA-Z0-9]/g,'-'))
    await mkdir(folder,{recursive:true})
    await writeFile(join(folder,uuid(n)+'.jsonl'),JSON.stringify({
      type:'user',sessionId:uuid(n),message:{content:'Test '+n},cwd
    }))
  }
  for(let n=1;n<=6;n++)await write(n,n<=2?parent:other)
  const record=async(dir,n,cli,archived)=>writeFile(join(dir,'local_'+uuid(n)+'.json'),JSON.stringify({
    sessionId:'local_'+uuid(n),cliSessionId:uuid(cli),isArchived:archived,title:'Desktop metadata'
  }))
  await record(first,10,1,false)
  await record(first,11,2,true)
  await record(second,12,3,true)
  await record(second,13,4,false)
  await writeFile(index,JSON.stringify({v:1,archived:['local_'+uuid(10)]}))
  await writeFile(join(second,'deleted_'+uuid(13)),'0')
  const roots=await claudeDesktopRoots(home,{})
  const load=id=>claudeSessions(null,id,cfg,roots)
  assert.deepEqual((await load()).map(x=>x.id).sort(),[uuid(5),uuid(6)])
  assert.deepEqual(await load(uuid(1)),[])
  assert.deepEqual(await load(uuid(3)),[])
  const groups=sessionProjects(repo,await load(),labels,'claude')
  assert.deepEqual(groups.map(g=>g.name),['Ander'])
  assert.doesNotMatch(projectList(groups,'Test 1',uuid(1),new Map(),{esc:x=>x,icon:x=>x}).html,/Test 1/)
  await writeFile(index,JSON.stringify({v:1,archived:[]}))
  await record(first,11,2,false)
  assert.deepEqual((await load()).map(x=>x.id).sort(),[1,2,5,6].map(uuid))
  assert.equal((await load(uuid(1)))[0].label,'Test 1')
  await record(first,10,1,true)
  assert.deepEqual(await load(uuid(1)),[])
})

test('archiving from Claude Desktop while picking is rechecked before linking',async t=>{
  const home=await fixture(t),root=join(home,'repo'),config=join(home,'.claude')
  const folder=join(config,'projects',root.replace(/[^a-zA-Z0-9]/g,'-'))
  const desktop=join(home,'claude-code-sessions'),org=join(desktop,uuid(99),uuid(98))
  for(const path of [org,root,folder])await mkdir(path,{recursive:true})
  await git(root,['init','-q'])
  await writeFile(join(folder,uuid(2)+'.jsonl'),JSON.stringify({type:'user',cwd:root,message:{content:'Test'}}))
  await writeFile(join(org,'local_'+uuid(1)+'.json'),JSON.stringify({sessionId:'local_'+uuid(1),cliSessionId:uuid(2)}))
  const service=await start({dbPath:':memory:',invoke:async(p,path,request)=>{
    assert.ok(request.list)
    return claudeSessions(null,request.session,config,[desktop])
  }})
  t.after(()=>service.close())
  const {revision,branch,base}=await service.api('open',{root})
  const ctx={root,base,branch,revision,provider:'claude'}
  const groups=await service.api('sessions',ctx)
  assert.equal(groups[0].sessions[0].id,uuid(2))
  await writeFile(join(org,'archived-sessions.idx'),JSON.stringify({v:1,archived:['local_'+uuid(1)]}))
  await assert.rejects(service.api('link',{...ctx,session:uuid(2)}),e=>e.code==='SESSION_UNAVAILABLE')
  assert.deepEqual(await service.api('sessions',ctx),[])
})

test('Codex hides empty or archived projects, even if an old row has its ID or folder',()=>{
  const projects=[...labels,{id:'three',name:'Leeg',rootPaths:[other+'2']},
    {id:'four',name:'Archief',rootPaths:[repo],isArchived:true}]
  const rows=[row(1,repo),{...row(2,other),projectId:'four'},row(3,other)]
  const groups=sessionProjects(repo,rows,projects,'codex')
  assert.deepEqual(groups.map(g=>g.name),['Ander'])
  assert.deepEqual(groups[0].sessions.map(x=>x.id),[uuid(3)])
  assert.deepEqual(sessionProjects(repo,[],projects,'codex'),[])
  assert.equal(sessionProjects(repo,[row(1,repo)],projects,'claude')[0].name,'ExampleWorkspace')
})

test('closest project wins, siblings require confirmation, folder fallback works without desktop metadata',()=>{
  const sibling=join(parent,'Api')
  assert.equal(containsDir(parent,other),false)
  assert.equal(containsDir(parent,repo),true)
  if(process.platform==='win32'){
    assert.equal(containsDir('C:\\PROJECTS\\ExampleWorkspace','\\\\?\\C:\\projects\\ExampleWorkspace\\Application'),true)
    assert.equal(containsDir('C:\\projects','D:\\projects\\Application'),false)
  }
  const rows=[row(1,parent),row(3,repo),row(2,sibling)]
  const parts=sessionProjects(repo,rows,labels,'codex').find(g=>g.current)
  assert.deepEqual(parts.sessions.map(s=>s.id),[uuid(3),uuid(2),uuid(1)])
  assert.deepEqual(parts.sessions.map(s=>s.external),[false,true,false])
  const nested={id:'nested',name:'Nested',rootPaths:[other+'2',repo]}
  assert.equal(sessionProjects(repo,rows,[...labels,nested],'codex').find(g=>g.current).name,'Nested')
  assert.equal(sessionProjects(repo,[row(1,parent)],[],'claude').find(g=>g.current).path,parent)
})

test('picker opens current and linked folders, filters across projects and escapes labels',()=>{
  const groups=sessionProjects(repo,[row(1,parent),{...row(2,other),label:'<test>'}],labels,'codex')
  const render=(term='',id,expanded=new Map())=>projectList(groups,term,id,expanded,{
    icon:n=>n,esc:s=>String(s).replaceAll('<','&lt;')
  })
  assert.match(render().html,/Gesprek 1/)
  assert.doesNotMatch(render().html,/&lt;test/)
  assert.match(render('',uuid(2)).html,/&lt;test/)
  assert.doesNotMatch(render('',uuid(2)).html,/<test>/)
  assert.match(render('ander fix/2').html,/&lt;test/)
  assert.equal(render('ander fix/2').total,1)
  assert.equal(render('onbekend').html,'')
  assert.equal(projectList([{...groups[0],sessions:[]}],'',undefined,new Map(),{esc:x=>x,icon:x=>x}).html,'')
  assert.doesNotMatch(render('',null,new Map([[1,false]])).html,/Gesprek 1/)
})

test('linking is confirmed server-side per provider and resumes in the review repository',async t=>{
  const dir=await fixture(t),root=join(dir,'Application')
  await mkdir(root)
  await git(root,['init','-q'])
  await writeFile(join(root,'file.txt'),'hello\n')
  const calls=[]
  const service=await start({dbPath:':memory:',invoke:async(provider,cwd,request)=>{
    if(request.list)return [row(1,dir),row(2,other)]
    calls.push({provider,cwd,request})
    return {answer:'OK',session:request.session}
  }})
  t.after(()=>service.close())
  const doc=await service.api('open',{root})
  for(const provider of ['claude','codex']){
    const call=(route,args={})=>service.api(route,{root,base:doc.base,branch:doc.branch,revision:doc.revision,id:doc.groups[0].id,provider,...args})
    await call('sessions')
    await call('link',{session:uuid(1)})
    await assert.rejects(call('link',{session:uuid(2),sessionDir:root}),/Bevestig/)
    await call('link',{session:uuid(2),confirmExternal:true})
    await call('chat',{question:'Wat gebeurt hier?',sessionDir:root})
    assert.equal(calls.at(-1).cwd,root)
    assert.equal(calls.at(-1).request.sessionDir,other)
    assert.equal(calls.at(-1).request.session,uuid(2))
    assert.equal(calls.at(-1).request.edit,false)
  }
  assert.equal(calls.length,2)
})
