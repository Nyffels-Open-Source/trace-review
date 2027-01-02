import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,realpath,rm,unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {git,baseLines,collect} from '../lib/git.mjs'
import {start} from '../engine.mjs'
import {createCodeView} from '../web/code.js'
import {changeRows,codeRenderer,fileSections} from '../web/diff.js'

async function repo(t){
  const root=await realpath(await mkdtemp(join(tmpdir(),'trace-file-')))
  t.after(()=>rm(root,{recursive:true,force:true}))
  await git(root,['init','-q'])
  return {root,put:(n,data)=>writeFile(join(root,n),data),stage:()=>git(root,['add','--all'])}
}

function versions(base,hunks){
  const before=[],after=[]
  for(const s of fileSections(base,hunks)){
    if(!s.hunk){
      assert.equal(s.now,after.length+1)
      assert.equal(s.old,before.length+1)
      before.push(...base.slice(s.old-1,s.end-1))
      after.push(...base.slice(s.old-1,s.end-1))
      continue
    }
    for(const row of changeRows(s.hunk)){
      if(row.text!==undefined){
        assert.equal(row.old,before.length+1)
        assert.equal(row.now,after.length+1)
        before.push(row.text)
        after.push(row.text)
      }else{
        if(row.left){assert.equal(row.left.n,before.length+1);before.push(row.left.text)}
        if(row.right){assert.equal(row.right.n,after.length+1);after.push(row.right.text)}
      }
    }
  }
  return {before,after}
}

test('complete source follows the reviewed index snapshot and preserves leading, middle and trailing context',async t=>{
  const {root,put,stage}=await repo(t)
  const before=Array.from({length:85},(_,i)=>'line '+i)
  before[32]=''
  const after=before.slice()
  after.splice(61,1,'changed','extra')
  after.splice(12,2,'short')
  const path='Café [1].cs'
  await put(path,before.join('\r\n')+'\r\n')
  await stage()
  await put(path,after.join('\r\n')+'\r\n')
  const doc=await collect(root,':index')
  const {hunks}=doc.files[0]
  assert.equal(hunks.length,2)
  await put(path,'later edit')
  await stage()
  const base=await baseLines(doc,hunks[0].id)
  assert.deepEqual(versions(base,hunks),{before,after})
  assert.throws(()=>fileSections(['wrong'],hunks),/Vernieuw/)
})

test('new, empty, deleted and newline-only changes have no extra lines',async t=>{
  const {root,put,stage}=await repo(t)
  await put('deleted.ts','a\nb\n')
  await put('end.ts','abc\n')
  await stage()
  await unlink(join(root,'deleted.ts'))
  await put('end.ts','abc')
  await put('new.ts','hello\n\nworld')
  await put('empty.ts','')
  const doc=await collect(root,':index')
  const expected={'deleted.ts':[['a','b'],[]],'new.ts':[[],['hello','','world']],'empty.ts':[[],[]],'end.ts':[['abc'],['abc']]}
  assert.equal(doc.files.length,4)
  for(const f of doc.files){
    const base=await baseLines(doc,f.hunks[0].id)
    const [before,after]=expected[f.path]
    assert.deepEqual(versions(base,f.hunks),{before,after})
  }
  const end=doc.files.find(f=>f.path==='end.ts')
  assert.equal(changeRows(end.hunks[0])[0].right.noNewline,true)
})

test('fileBase only accepts readable hunks of the selected group and current revision',async t=>{
  const {root,put,stage}=await repo(t)
  await put('a.ts','before\n')
  await stage()
  await put('a.ts','after\n')
  await put('b.ts','unrelated\n')
  await put('binary.dat',Buffer.from([0,5]))
  const service=await start({dbPath:':memory:'})
  t.after(()=>service.close())
  const doc=await service.api('open',{root,base:':index'})
  const read=(path,other=path,revision=doc.revision)=>service.api('fileBase',{
    root,branch:doc.branch,base:doc.base,revision,id:doc.groups.find(g=>g.paths.includes(path)).id,
    hunk:doc.files.find(f=>f.path===other).hunks[0].id
  })
  assert.deepEqual(await read('a.ts'),['before'])
  await assert.rejects(read('a.ts','b.ts'),/selectie/)
  await assert.rejects(read('binary.dat'),/selectie/)
  await assert.rejects(read('a.ts','a.ts','old'),/verouderd/)
})

test('two-column rows align unequal replacements, escape source, and keep unified deletion ordering',()=>{
  const h={oldStart:1,newStart:1,lines:[' keep','-one','-two','+<new>',' end','+added']}
  const rows=changeRows(h)
  assert.equal(rows[1].left.n,2)
  assert.equal(rows[1].right.n,2)
  assert.equal(rows[2].right,undefined)
  assert.equal(rows[4].left,undefined)
  const esc=s=>s.replaceAll('<','&lt;').replaceAll('>','&gt;')
  const split=codeRenderer(esc,true).changes(h),unified=codeRenderer(esc,false).changes(h)
  assert.equal((split.match(/code-pair/g)||[]).length,5)
  assert.equal((split.match(/code-gap/g)||[]).length,2)
  assert.ok(!split.includes('<new>'))
  assert.match(unified,/one.*two.*&lt;new&gt;.*end.*added/)
})

test('file controls identify blocks from other items and withhold approval for hidden changes',t=>{
  const saved=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{value:{codeExtent:'changes'},configurable:true})
  t.after(()=>{if(saved)Object.defineProperty(globalThis,'localStorage',saved);else delete globalThis.localStorage})
  const noop=()=>''
  let scope
  const slot={},el={isConnected:true,querySelector:q=>q==='.code-sheet'?slot:null}
  const view=createCodeView({esc:s=>s,icon:noop,iconize:noop,btn:(a,t,c,label)=>a+' '+(t||label),tally:noop,
    explanations:{button:noop,slot:noop,inline:()=>()=>''},onFile:noop,onApproval:value=>scope=value})
  const file={path:'demo.js',status:'M',hunks:['a','b'].map(id=>({id,oldStart:1,newStart:1,lines:['-old','+new']}))}
  const groups=['a','b'].map(id=>({ids:[id],paths:[file.path],title:id}))
  const doc={files:[file],groups,approved:[]}
  view.show(el,doc,groups[0])
  assert.equal(scope.complete,false)
  assert.match(slot.innerHTML,/Blok 1 van 2/)
  assert.match(slot.innerHTML,/hunk:a Blok goedkeuren/)
  assert.doesNotMatch(slot.innerHTML,/hunk:b/)
  view.show(el,doc,{ids:['a','b'],paths:[file.path]})
  assert.deepEqual(scope,{path:file.path,ids:['a','b'],complete:true})
  file.layout=['a',{hidden:true},'b']
  view.show(el,doc,{ids:['a','b'],paths:[file.path]})
  assert.equal(scope,null)
})

test('whole additions and deletions use one column without changing saved comparison settings',t=>{
  for(const name of ['localStorage','CSS']){
    const descriptor=Object.getOwnPropertyDescriptor(globalThis,name)
    Object.defineProperty(globalThis,name,{value:{},writable:true,configurable:true})
    t.after(()=>{
      if(descriptor)Object.defineProperty(globalThis,name,descriptor)
      else delete globalThis[name]
    })
  }
  globalThis.CSS={escape:s=>s}
  const noop=()=>''
  for(const codeExtent of ['changes','full']){
    globalThis.localStorage={codeLayout:'split',codeExtent}
    const slot={},el={isConnected:true,querySelector:q=>q==='.code-sheet'?slot:null,closest:()=>null}
    const view=createCodeView({api:()=>assert.fail('unexpected Git request'),esc:s=>s,icon:noop,iconize:noop,btn:noop,tally:noop,
      explanations:{button:noop,slot:noop,inline:()=>()=>''},onFile:noop})
    const files=['A','?','D'].map((status,i)=>({
      status,path:i+'.txt',hunks:[{id:String(i),oldStart:1,newStart:1,lines:status==='D'?['-one','-two']:['+one','+two']}]
    }))
    const group={ids:['0','1','2'],paths:files.map(f=>f.path)}
    view.show(el,{files,approved:[]},group)
    for(const [i,f] of files.entries()){
      view.action('file',i)
      assert.doesNotMatch(el.innerHTML,/code-choice|code-columns|code:(changes|full|unified|split|filter)/)
      assert.match(el.innerHTML,/code:screen/)
      assert.doesNotMatch(slot.innerHTML,/code-gap|code-pair|class="hunk"/)
      assert.equal(slot.innerHTML.match(/class="code-cell (added|removed)"/g).length,2)
      assert.match(slot.innerHTML,f.status==='D'?/code-cell removed/:/code-cell added/)
      assert.match(slot.innerHTML,/one.*two/s)
    }
    assert.deepEqual(globalThis.localStorage,{codeLayout:'split',codeExtent})
    if(codeExtent==='changes'){
      files[0].status='M'
      view.action('file',0)
      assert.match(el.innerHTML,/code:split" aria-pressed="true"/)
      assert.match(el.innerHTML,/code:changes" aria-pressed="true"/)
      assert.equal(slot.innerHTML.match(/class="code-columns"/g).length,1)
    }
  }
})
