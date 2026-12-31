import test from 'node:test'
import assert from 'node:assert/strict'
import {shotKey,outdated,hasVisualChanges} from '../web/screenshots.js'
import {view} from '../lib/store.mjs'

const doc={root:'demo',branch:'main',base:'HEAD',revision:'a',files:[
  {path:'total.js',hunks:[{id:'one',lines:['+1'],add:1,del:0}]}]}
const state={approved:{},plan:[]}

test('images stay associated with the same item but go stale independently',()=>{
  const group=view(doc,state).groups[0]
  const image={id:group.id,revision:'a'}
  const changed={...doc,revision:'b',files:[{...doc.files[0],hunks:[{id:'two',lines:['+2'],add:1,del:0}]}]}
  const next=view(changed,{...state,visuals:[{...image,title:group.title,paths:group.paths}]}).groups[0]
  assert.equal(shotKey(doc,group,'after'),shotKey(changed,next,'after'))
  assert.equal(outdated(doc,group,image),false)
  assert.equal(outdated(changed,next,next.visual),true)
  assert.equal(outdated(changed,group,image),false)
  assert.equal(outdated(doc,next,image),true)
  assert.equal(outdated(changed,next,{id:next.id,revision:'b'}),false)
})

test('screenshots are isolated by version side, comparison, path and session selection',()=>{
  const group=view(doc,state).groups[0]
  const key=shotKey(doc,group,'before')
  assert.notEqual(key,shotKey(doc,group,'after'))
  assert.notEqual(key,shotKey(doc,{...group,paths:['other.js']},'before'))
  for(const patch of [{root:'other'},{branch:'fix'},{base:':index'},{scope:{mode:'session',token:'x'}}]){
    assert.notEqual(key,shotKey({...doc,...patch},group,'before'))
  }
})

test('visual changes use selected diff lines and exclude test, context and backend code',()=>{
  const files=[
    ['api/Report.cs','+return response.Text;'],
    ['web/main.js','+button.textContent = label'],
    ['page.spec.tsx','+<h1>Test</h1>'],
    ['page.css','-color: red'],
    ['page.html','+<!-- comment -->'],
    ['web/prices.ts','+return price * 2'],
    ['settings.component.html','+<label>Save</label>'],
    ['docs/example.html','+<b>demo</b>'],
    ['backend/orders.ts','+id: number;'],
    ['api/orders.ts','+return query<Order>()']
  ].map(([path,line],id)=>({path,hunks:[{id,lines:[' <b>unchanged</b>',line]}]}))
  const visual=(...ids)=>hasVisualChanges({files},{ids})
  assert.equal(visual(0,2,4,5,7,8,9),false)
  for(const id of [1,3,6])assert.equal(visual(0,id),true)
  files[1].hunks.push({id:9,lines:['+const count = 2']})
  assert.equal(visual(9),false)
})

test('folder images use distinct keys and become stale when selected blocks change',()=>{
  const root={folder:'',ids:['a'],paths:['web/page.html']}
  assert.notEqual(shotKey(doc,root,'before'),shotKey(doc,{...root,folder:'web'},'before'))
  assert.equal(outdated(doc,root,{...root}),false)
  assert.equal(outdated(doc,{...root,ids:['b']},root),true)
})
