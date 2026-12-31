import test from 'node:test'
import assert from 'node:assert/strict'
import {buildTree,revealPath,fileChoice,renderTree,folderSelection} from '../web/tree.js'
import {filtered} from '../web/review.js'

function model(){
  const file=(path,...ids)=>({path,hunks:ids.map(id=>({id}))})
  const files=[file('web/forms/Order.ts','a','b'),file('api/Order.ts','c'),file('README.md','d'),file('icon.png','e')]
  const group=(title,ids,fileNumbers,done=false)=>({title,ids,paths:fileNumbers.map(n=>files[n].path),done})
  const groups=[group('Validatie',['a','c'],[0,1]),group('Filter',['b'],[0],true),group('Tekst',['d'],[2]),
    {...group('Afbeelding',['e'],[3]),blocked:true}]
  return {files,groups,approved:['b']}
}
const tree=(doc,query='',onlyOpen=false)=>buildTree(doc,filtered(doc.groups,query,onlyOpen),onlyOpen,query)
const draw=(data,doc,collapsed=new Set())=>renderTree(data,{doc,selected:0,path:doc.files[0].path,collapsed,icon:()=>'',esc:s=>s.replaceAll('<','&lt;')})

test('root and folder visuals follow search and open filters down to individual blocks',()=>{
  const doc=model(),data=tree(doc)
  assert.match(draw(data,doc),/data-act="dirVisual:"/)
  assert.match(draw(data,doc),/data-act="dirVisual:web%2Fforms"/)
  assert.deepEqual(folderSelection(data,doc,'web',false).ids,['a','b'])
  assert.deepEqual(folderSelection(data,doc,'',false).ids,['a','b','c','d'])
  assert.equal(folderSelection(data,doc,'',false).skipped,1)
  assert.deepEqual(folderSelection(tree(doc,'web',true),doc,'',true).ids,['a'])
  doc.approved.push('a')
  assert.deepEqual(folderSelection(tree(doc,'',true),doc,'',true).ids,['c','d'])
})

test('folders retain full repository paths, disambiguate equal names and include each changed file once',()=>{
  const doc=model(),data=tree(doc)
  assert.deepEqual(data.root.dirs.map(d=>d.name),['api','web'])
  assert.deepEqual(data.root.dirs[1].dirs.map(d=>d.path),['web/forms'])
  assert.deepEqual(data.paths.get(0),['api/Order.ts','web/forms/Order.ts'])
  assert.equal(data.root.count,4)
  assert.equal(data.files.get(0).state,'partial')
  assert.equal(data.files.get(1).state,'open')
  assert.equal(data.files.get(3).state,'lock')
  assert.equal(data.files.get(0).entries.length,2)
  assert.equal(fileChoice(data.files.get(0),1),1)
  assert.equal(fileChoice(data.files.get(0),2),0)
  assert.equal((draw(data,doc).match(/data-act="file:/g)||[]).length,4)
  assert.equal(data.order.filter(i=>i===0).length,1)
})

test('closing a directory hides descendants and reopening the selected path preserves other collapses',()=>{
  const doc=model(),data=tree(doc)
  const collapsed=new Set(['web','web/forms','web/forms/Order.ts','api'])
  assert.doesNotMatch(draw(data,doc,collapsed),/data-act="file:0"/)
  revealPath(collapsed,'web/forms/Order.ts')
  assert.deepEqual([...collapsed],['api'])
  const html=draw(data,doc,collapsed)
  assert.match(html,/data-act="file:0" class="tree-pick" aria-current="true"/)
  assert.match(html,/data-act="part:0\/1"/)
  assert.doesNotMatch(html,/data-act="file:1"/)
})

test('reviewing one file in a cross-file group changes only that file’s status',()=>{
  const doc=model()
  doc.approved.push('a')
  doc.groups[0].checked=1
  const snapshot=structuredClone(doc)
  const data=tree(doc)
  assert.equal(data.files.get(0).state,'ok')
  assert.equal(data.root.dirs[1].done,1)
  assert.equal(data.files.get(1).state,'open')
  assert.deepEqual(tree(doc,'',true).paths.get(0),['api/Order.ts'])
  assert.deepEqual(tree(doc,'WEB/forms').order,[0,1])
  assert.deepEqual(tree(doc,'validatie').order,[0])
  assert.equal(tree(doc,'missing').root.count,0)
  assert.deepEqual(doc,snapshot)
})

test('only deleted filenames are struck through, separately from their review state',()=>{
  const doc=model()
  Object.assign(doc.files[0],{status:'D'})
  Object.assign(doc.files[1],{status:'M',additions:0,deletions:20})
  Object.assign(doc.files[2],{status:'R',oldPath:'OLD.md'})
  Object.assign(doc.files[3],{status:'D',omitted:'Binair bestand'})
  const html=draw(tree(doc),doc)
  assert.deepEqual(html.match(/<del>.*?<\/del>/g),['<del>Order.ts</del>','<del>icon.png</del>'])
  assert.match(html,/web\/forms\/Order.ts · Verwijderd · 1 van 2 blokken/)
  assert.match(html,/api\/Order.ts · Open/)
  assert.match(html,/icon.png · Verwijderd · Extern controleren/)
  assert.doesNotMatch(html,/<del>README.md/)
  doc.approved.push('a')
  assert.match(draw(tree(doc),doc),/web\/forms\/Order.ts · Verwijderd · Goedgekeurd/)
  assert.doesNotMatch(draw(tree(doc,'Order.ts',true),doc),/<del>/)
  doc.files[0].status='M'
  assert.doesNotMatch(draw(tree(doc),doc),/<del>Order.ts/)
})

test('filenames are escaped and tree paths are encoded safely as action identifiers',()=>{
  const doc=model()
  doc.files[1].path='test:map/<img>.ts'
  doc.files[1].status='D'
  assert.match(draw(tree(doc),doc),/<del>&lt;img>.ts<\/del>/)
  assert.match(draw(tree(doc),doc),/folder:test%3Amap/)
  assert.doesNotMatch(draw(tree(doc),doc),/<img>/)
})

test('added and untracked filenames are marked independently of review status',()=>{
  const doc=model()
  doc.files[0].status='A'
  doc.files[1].status='?'
  doc.files[1].path='api/<Order>.ts'
  doc.files[2].status='M'
  const html=draw(tree(doc),doc)
  assert.match(html,/<ins>Order.ts<\/ins>/)
  assert.match(html,/<ins>&lt;Order>.ts<\/ins>/)
  assert.match(html,/Order.ts · Toegevoegd · 1 van 2 blokken/)
  assert.match(html,/&lt;Order>.ts · Toegevoegd · Open/)
  assert.doesNotMatch(html,/<ins>README.md|<Order>/)
})
