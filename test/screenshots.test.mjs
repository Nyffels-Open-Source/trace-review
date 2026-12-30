import test from 'node:test'
import assert from 'node:assert/strict'
import {shotKey,outdated} from '../web/screenshots.js'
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
  assert.equal(outdated(changed,group,image),true)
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
