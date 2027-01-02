import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,realpath,writeFile,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {git} from '../lib/git.mjs'
import {start} from '../engine.mjs'
import {readExplanation,explanationPrompt} from '../lib/explain.mjs'
import {claudeError} from '../lib/agents.mjs'
import {codeRenderer} from '../web/diff.js'
import {splitFor,splitAnswer,explanationTarget,createExplanations} from '../web/explain.js'
import {outdated} from '../web/screenshots.js'

const answer={before:'Drempel 75.',after:'Drempel 50.',evidence:'checkout gebruikt deliveryFee.',possible:'Sommige kopers betalen minder.',check:'Controleer 49 en 50.'}
const id='40000000-0000-4000-8000-000000000001'
test('Claude login errors explain the recovery step without forwarding the auth response',()=>{
  assert.match(claudeError('Failed to authenticate: OAuth session expired and could not be refreshed'),/Meld je opnieuw aan/)
  assert.equal(claudeError('Onderbroken'),'Onderbroken')
})
async function repo(t){
  const root=await realpath(await mkdtemp(join(tmpdir(),'trace-explain-')))
  const put=(name,data)=>writeFile(join(root,name),data)
  await git(root,['init','-q'])
  await put('delivery.ts','export function deliveryFee(x: number){return x >= 75 ? 0 : 4}\n')
  await put('checkout.ts',"import { deliveryFee } from './delivery'\nexport function checkout(total: number){return total + deliveryFee(total)}\n")
  await git(root,['add','--all'])
  const code='export function deliveryFee(x: number){return x >= 50 ? 0 : 4}\n'
  await put('delivery.ts',code)
  await put('price.ts','export const price = 3\n')
  const calls=[]
  let work=async()=>({answer:JSON.stringify(answer),session:id})
  const service=await start({dbPath:':memory:',invoke:async(provider,dir,request,signal)=>{
    if(request.list)return [{id,label:'Levering'}]
    if(request.analysis&&request.prompt.includes('Groepeer genummerde'))return {answer:'{"groups":[{"title":"Verzending","summary":"Bedrag","ids":[0,1]}]}'}
    calls.push({provider,request})
    return work(signal)
  }})
  t.after(async()=>{service.close();await rm(root,{recursive:true,force:true})})
  const init=await service.api('open',{root,base:':index'})
  const ctx={root,base:init.base,branch:init.branch,revision:init.revision,provider:'codex'}
  const doc=await service.api('plan',ctx)
  assert.equal(doc.groups[0].ids.length,2)
  const call=(route,data={})=>service.api(route,{...ctx,id:doc.groups[0].id,...data})
  return {root,put,code,doc,calls,call,setWork:fn=>work=fn}
}

test('whole explanation isolates the linked provider, only reads, includes callers and never approves or submits a custom edit',async t=>{
  const {root,doc,calls,call,code}=await repo(t)
  const before=await git(root,['status','--porcelain'])
  await call('sessions')
  await call('link',{session:id})
  const result=await call('explain',{edit:true,question:'arbitrary-edit-instruction'})
  assert.deepEqual(result.explanation,answer)
  assert.equal(calls.length,1)
  const {provider,request}=calls[0]
  assert.equal(provider,'codex')
  assert.equal(request.session,undefined)
  assert.equal(request.analysis,true)
  assert.equal(request.edit,false)
  assert.doesNotMatch(request.prompt,/arbitrary-edit-instruction/)
  const payload=JSON.parse(request.prompt.split('\n').at(-1))
  assert.equal(payload.diff.length,2)
  assert.ok(payload.verwijzingen.some(r=>r.path==='checkout.ts'&&r.source==='TypeScript'&&r.use.includes('deliveryFee(total)')))
  assert.equal(await readFile(join(root,'delivery.ts'),'utf8'),code)
  assert.equal(await git(root,['status','--porcelain']),before)
  const after=await call('open')
  assert.deepEqual(after.approved,doc.approved)
  assert.deepEqual(after.messages,[])
  assert.equal(after.sessionLabels.codex,'Levering')
})

test('block explanation sends exactly one hunk, keeps follow-up chat separate and approval is separate',async t=>{
  const {doc,calls,call,setWork}=await repo(t)
  const hunk=doc.files.find(f=>f.path==='delivery.ts').hunks[0].id
  const sections=[{side:'new',from:1,to:1,explanation:'De grens voor gratis levering daalt naar 50.'}]
  setWork(async()=>({answer:JSON.stringify({...answer,sections}),session:id}))
  await assert.rejects(call('explain',{hunk:'foreign'}),/leesbaar blok/)
  await assert.rejects(call('explain',{id:'foreign'}),/leesbaar onderdeel/)
  assert.equal(calls.length,0)
  const result=await call('explain',{provider:'claude',hunk})
  assert.deepEqual(result.explanation.sections,sections)
  setWork(async()=>({answer:JSON.stringify(answer),session:id}))
  assert.equal(calls[0].provider,'claude')
  assert.equal(calls[0].request.edit,false)
  assert.equal(result.sessions,undefined)
  assert.equal(calls[0].request.analysis,true)
  assert.deepEqual(JSON.parse(calls[0].request.prompt.split('\n').at(-1)).diff.map(h=>h.path),['delivery.ts'])
  const chat=await call('chat',{provider:'claude',hunk,question:'En de grenswaarde?'})
  assert.equal(calls[1].request.session,undefined)
  assert.equal(calls[1].request.edit,false)
  assert.doesNotMatch(calls[1].request.prompt,/price.ts/)
  assert.deepEqual(chat.approved,[])
  assert.deepEqual((await call('approve',{hunk})).approved,[hunk])
})

test('block steps use the displayed old and new file numbers and stay inside the supplied diff',()=>{
  const h={path:'import.ts',oldStart:70,newStart:9,lines:[' start','-old','+loop','+match',' end','+save','\\ No newline at end of file']}
  const prompt=explanationPrompt([h],null,true)
  assert.match(prompt,/sections/)
  assert.equal(JSON.parse(prompt.split('\n').at(-1)).diff[0].diff,'70|9  start\n71| -old\n|10 +loop\n|11 +match\n72|12  end\n|13 +save')
  const loop={side:'new',from:10,to:11,explanation:'Koppel de regels.'}
  const removed={side:'old',from:71,to:71,explanation:'De oude stap vervalt.'}
  const save={side:'new',from:13,to:13,explanation:'Sla op.'}
  const reply=JSON.stringify({...answer,sections:[save,loop,removed,loop,null,{...loop,to:99},
    {...loop,from:12,to:12},{...loop,from:11,to:10},{...save,side:'other'}]})
  assert.deepEqual(readExplanation(reply,h),{...answer,sections:[removed,loop,save]})
  assert.deepEqual(readExplanation(reply),answer)
  assert.deepEqual(readExplanation(JSON.stringify(answer),h),answer)
  const long={...h,lines:[' start','+loop','+'+'x'.repeat(48000),'+save']}
  assert.deepEqual(readExplanation(reply,long),{...answer,incomplete:true})
})

test('stale or cancelled explanations do not bind a new session or make any decisions',async t=>{
  const {put,call,setWork}=await repo(t)
  setWork(async()=>{
    await call('stop')
    return {answer:JSON.stringify(answer),session:id}
  })
  await assert.rejects(call('explain'),/gestopt/)
  setWork(async()=>{
    await put('price.ts','export const price = 4\n')
    return {answer:JSON.stringify(answer),session:id}
  })
  await assert.rejects(call('explain'),/gewijzigd/)
  const fresh=await call('open')
  assert.deepEqual(fresh.sessions,{})
  assert.deepEqual(fresh.approved,[])
  assert.deepEqual(fresh.messages,[])
})

test('rendering separates scope, provider, session and revision, with no executable model markup',()=>{
  const doc={root:'repo',base:'HEAD',branch:'main',revision:'a',sessions:{codex:id},approved:[],
    files:[{path:'app.ts',hunks:[{id:'one'},{id:'two'}]}],groups:[
      {id:'first',ids:['one'],paths:['app.ts']},{id:'second',ids:['two'],paths:['app.ts']}]}
  const current=doc.groups[0],local=explanationTarget(doc,current,'one')
  assert.equal(explanationTarget(doc,current,'two').group.id,'second')
  assert.equal(explanationTarget(doc,current,'bad'),undefined)
  const context={doc,current,provider:'codex'}
  const escape=s=>s.replaceAll('<','&lt;')
  const notes=createExplanations({getContext:()=>context,name:p=>p,icon:()=>'',esc:escape,message:escape,btn:(a,t)=>a+' '+t})
  assert.match(notes.button(),/Leg wijziging uit/)
  assert.match(notes.button('one'),/Leg dit blok uit/)
  notes.save(local,{answer:{...answer,before:'<script>test</script>',sections:[
    {side:'new',from:10,to:15,explanation:'<script>loop</script>'},{side:'old',from:20,to:20,explanation:'Vervallen.'}]}})
  const html=notes.body('one')
  assert.doesNotMatch(html,/<script>/)
  assert.doesNotMatch(html,/Stap voor stap|Regels 10–15/)
  for(const split of [true,false]){
    const rows=codeRenderer(escape,split).changes({oldStart:20,newStart:10,lines:['-old','+next']},notes.inline('one'))
    assert.match(rows,/Voorheen · Regel 20.*Vervallen.*old/s)
    assert.match(rows,/Nu · Regels 10–15.*&lt;script>loop.*next/s)
    assert.match(rows,/askLine:new:10:15 Doorvragen/)
    assert.match(rows,/data-line="old:20"/)
    assert.match(rows,/data-line="new:10"/)
    assert.doesNotMatch(rows,/<script>/)
  }
  for(const s of ['Onderbouwing en controle','Drempel 50.','askExplanation:one Doorvragen','editExplanation:one Aanpassing vragen'])assert.ok(html.includes(s),s)
  assert.doesNotMatch(html,/acceptExplanation/)
  assert.equal(notes.body('all'),'')
  assert.equal(notes.body('two'),'')
  doc.approved=['one']
  assert.doesNotMatch(notes.body('one'),/acceptExplanation/)
  context.provider='claude'
  assert.equal(notes.body('one'),'')
  context.provider='codex'
  doc.sessions.codex='different'
  assert.equal(notes.body('one'),'')
  doc.sessions.codex=id
  doc.revision='b'
  assert.equal(notes.body('one'),'')
  assert.deepEqual(readExplanation('```json\n'+JSON.stringify(answer)+'\n```'),answer)
  assert.throws(()=>readExplanation('{"before":"onvolledig"}'),/volledige uitleg/)
})

test('an explanation can finish while linked chat holds the session and project locks',async t=>{
  const {call,calls,setWork}=await repo(t)
  await call('sessions')
  await call('link',{session:id})
  const started=Promise.withResolvers(),release=Promise.withResolvers()
  setWork(async()=>{
    started.resolve()
    await release.promise
    return {answer:'OK',session:id}
  })
  const chat=call('chat',{question:'Wat verandert er?'})
  try{
    await Promise.race([started.promise,chat])
    setWork(async()=>({answer:JSON.stringify(answer)}))
    const result=await call('explain',{taskId:'independent'})
    assert.deepEqual(result.explanation,answer)
    assert.equal(calls[0].request.session,id)
    assert.equal(calls[1].request.session,undefined)
  }finally{
    release.resolve()
    await chat
  }
})

test('parallel reviews isolate both providers, cancellation and approvals', {timeout:60000},async t=>{
  const {doc,call,calls,setWork}=await repo(t)
  for(const provider of ['codex','claude']){
    await call('sessions',{provider})
    await call('link',{provider,session:id})
  }
  const started=Promise.withResolvers(),release=Promise.withResolvers()
  setWork(async signal=>{
    if(calls.length===2)started.resolve()
    await release.promise
    return {answer:JSON.stringify({scenario:'60',before:['4'],after:['0'],check:'50'}),session:id}
  })
  const a=call('explain',{taskId:'a'})
  const b=call('explain',{provider:'claude',taskId:'b',visual:true})
  const stopped=assert.rejects(a,/gestopt/)
  try{
    await Promise.race([started.promise,a,b])
    assert.equal(calls.length,2)
    for(const {request} of calls){
      assert.equal(request.analysis,true)
      assert.equal(request.edit,false)
      assert.equal(request.session,undefined)
    }
    await call('stop',{taskId:'a'})
    await call('approve',{hunk:doc.groups[0].ids[0]})
  }finally{release.resolve()}
  await stopped
  const {visual}=await b
  const after=await call('open')
  assert.deepEqual(after.sessions,{codex:id,claude:id})
  assert.deepEqual(after.approved,[doc.groups[0].ids[0]])
  assert.deepEqual(after.groups[0].visual,visual)
})

test('visuals are read-only, persisted and tied to the selection and comparison',async t=>{
  const {doc,calls,call,setWork,put}=await repo(t)
  const diagram={scenario:'60',before:['75','4'],after:['50','0'],check:'50'}
  setWork(async()=>({answer:JSON.stringify(diagram),session:id}))
  await assert.rejects(call('explain',{visual:true,hunk:doc.groups[0].ids[0]}),/leesbaar blok/)
  const {visual}=await call('explain',{visual:true,edit:true})
  assert.equal(calls[0].request.edit,false)
  assert.match(calls[0].request.prompt,/voor-en-na-schema/)
  assert.deepEqual(visual.diagram,diagram)
  assert.equal(visual.id,doc.groups[0].id)
  assert.equal(visual.revision,doc.revision)
  assert.deepEqual((await call('open')).groups[0].visual,visual)
  setWork(async()=>({answer:JSON.stringify({...diagram,after:[]})}))
  await assert.rejects(call('explain',{visual:true}),/geldig schema/)
  await put('extra.ts','export const extra = 1\n')
  const changed=await call('open')
  assert.deepEqual(changed.approved,[])
  assert.deepEqual(changed.groups.find(g=>g.id===visual.id).visual,visual)
  assert.notEqual(changed.revision,visual.revision)
  assert.equal(outdated(changed,changed.groups.find(g=>g.id===visual.id),visual),false)
})

test('root diagrams validate the visible blocks and persist independently of item diagrams',async t=>{
  const {doc,calls,call,setWork}=await repo(t)
  const diagram={scenario:'60',before:['75'],after:['50'],check:'50'}
  setWork(async()=>({answer:JSON.stringify(diagram)}))
  const folderIds=doc.groups[0].ids
  const body={visual:true,folder:'',folderIds}
  await assert.rejects(call('explain',{...body,folder:'elsewhere'}),/leesbaar blok/)
  await assert.rejects(call('explain',{...body,folderIds:['foreign']}),/leesbaar blok/)
  assert.equal(calls.length,0)
  const {visual}=await call('explain',body)
  assert.deepEqual(visual.ids,[...folderIds].sort())
  assert.equal(JSON.parse(calls[0].request.prompt.split('\n').at(-1)).diff.length,2)
  const after=await call('open')
  assert.deepEqual(after.folderVisuals,[visual])
  assert.equal(after.groups[0].visual,undefined)
  assert.equal(outdated(after,{folder:'',ids:[...folderIds].sort()},visual),false)
  assert.equal(outdated(after,{folder:'',ids:folderIds.slice(1)},visual),true)
  await call('approve',{hunk:folderIds[0]})
  await assert.rejects(call('explain',{...body,onlyOpen:true}),/leesbaar blok/)
})

test('split interfaces match unique files and preserve field changes',()=>{
  const file=(path,status,lines)=>({path,status,hunks:[{id:path,oldStart:1,lines:lines.map(l=>(status==='D'?'-':'+')+l)}]})
  const a=['export interface A {','  value: number | null;','}']
  const b=['export interface B {','  form: A;','}']
  const files=[file('forms.ts','D',[...a,'',...b]),file('a.ts','A',[a[0],'  value: string;','}']),file('b.ts','?',["import type {A} from './a';",...b])]
  const target={hunk:'forms.ts'}
  const result=splitAnswer(splitFor({files},target))
  assert.deepEqual(result.sections.map(s=>s.from),[1,5])
  const nested=[files[0],file('types/a.ts','A',a),file('types/b.ts','A',b)]
  assert.equal(splitFor({files:nested},target)[0].target.file,'types/a.ts')
  assert.equal(splitFor({files:[...nested,file('else/b.ts','A',b)]},target),undefined)
  assert.equal(splitFor({files:[{...files[0],layout:['partial']},...files.slice(1)]},target),undefined)
  assert.match(result.evidence,/value: number \| null → string/)
  assert.equal(splitFor({files:files.slice(0,2)},target),undefined)
  assert.equal(splitFor({files:[...files,files[1]]},target),undefined)
})
test('a short explanation does not need speculative fields',()=>{
  assert.deepEqual(readExplanation('{"after":"Alleen positieve bedragen.","possible":""}'),{after:'Alleen positieve bedragen.'})
  assert.throws(()=>readExplanation('{"after":" ","possible":"Risk"}'))
  assert.throws(()=>readExplanation('{"after":"Ok","check":true}'))
})
