import test from 'node:test'
import assert from 'node:assert/strict'
import {filtered,moveIndex,groupRefs,draftId,bindDrafts,emphasize,codeRange,pickPreview} from '../web/review.js'

test('search and open filter keep navigation within the same result set',()=>{
  const groups=[
    {title:'Factuur aanmaken',paths:['create.ts']},
    {title:'Weergave',paths:['view.ts']},
    {title:'Goedkeuring',paths:['Factuur/index.ts'],done:true},
    {title:'Totaal',paths:['total.ts'],summary:'factuur optellen'}
  ]
  const all=filtered(groups,'  FACTUUR ')
  assert.deepEqual(all,[0,2,3])
  assert.equal(moveIndex(all,0,-1),3)
  assert.equal(moveIndex(all,2),3)
  const open=filtered(groups,'factuur',true)
  assert.deepEqual(open,[0,3])
  assert.equal(moveIndex(open,2),3)
  assert.equal(moveIndex(open,3),0)
  assert.equal(moveIndex([3],3),3)
  assert.equal(moveIndex([],0),-1)
})

test('the impact map never places the callers of one symbol under another',()=>{
  const hit=symbol=>({symbol,path:'a.ts'})
  const a=hit('create'),b=hit('update'),c=hit('create')
  assert.deepEqual(groupRefs([a,b,{...b,test:true},c]),[
    {symbol:'create',items:[a,c]},{symbol:'update',items:[b]}
  ])
  assert.deepEqual(groupRefs([]),[])
})

test('drafts stay scoped to the file block, provider, session and repository after first response',()=>{
  const doc={root:'repo',branch:'main',base:'HEAD',sessions:{}}
  const group={id:'a'},scope={id:'part'}
  const key=(data=doc,provider='codex',hunk=scope)=>draftId(data,provider,group,hunk)
  const drafts=new Map([[key(),'volgende vraag'],[key(doc,'codex',null),'volledig onderdeel'],[key(doc,'claude'),'anders']])
  const reply={...doc,sessions:{codex:'new'}}
  bindDrafts(drafts,doc,reply,'codex')
  assert.equal(drafts.get(key(reply)),'volgende vraag')
  assert.equal(drafts.get(key(reply,'codex',null)),'volledig onderdeel')
  assert.equal(drafts.get(key(reply,'claude')),'anders')
  for(const other of [{base:'other'},{branch:'fix'},{root:'x'},{sessions:{codex:'old'}}]){
    assert.equal(drafts.has(key({...reply,...other})),false)
  }
  assert.equal(drafts.has(key(reply,'codex',{id:'part2'})),false)
})

test('confirmation identifies current lines, deleted ranges and metadata-only changes',()=>{
  const scope={path:'a.ts',oldStart:7,newStart:10}
  assert.equal(codeRange({...scope,lines:[' keep','-a','+b','+c','\\ No newline']}),'a.ts:10–12')
  assert.equal(codeRange({...scope,lines:['-a','-b']}),'a.ts:7–8 (voorheen)')
  assert.equal(codeRange({...scope,lines:[]}),'a.ts')
})

test('inline highlights preserve original code and never mark unrelated lines as a word replacement',()=>{
  assert.deepEqual(emphasize('return tax * 5','return tax * 2'),['return tax * ','5',''])
  assert.deepEqual(emphasize('abc','xyz'),['abc','',''])
  assert.deepEqual(emphasize('x < y && y > 3','x < y && y > 4'),['x < y && y > ','3',''])
  assert.equal(emphasize('a clean line').join(''),'a clean line')
})

test('preview follows the selected impact symbol across files and prefers an open matching hunk',()=>{
  const a={id:'a',member:'checkout'},b={id:'b',symbols:['invoice']},c={id:'c',member:'invoice'}
  const all=[a,b,c]
  assert.equal(pickPreview(all,[],'invoice'),b)
  assert.equal(pickPreview(all,['b'],'invoice'),c)
  assert.equal(pickPreview(all,['b','c'],'invoice'),b)
  assert.equal(pickPreview(all,['a']),b)
  assert.equal(pickPreview(all,[],'other'),a)
})
