import test from 'node:test'
import assert from 'node:assert/strict'
import {parseCommitSuggestion} from '../lib/commits.mjs'
import {commitPanel,localMessage} from '../web/commit.js'

test('commit suggestions accept wrapped JSON, a multiline title and optional bullets',()=>{
  const json=JSON.stringify({title:'\n Fix checkout\nmore',body:['- One','- Two']})
  assert.deepEqual(parseCommitSuggestion('Suggestion:\n'+json+'\nDone'),{title:'Fix checkout',body:'- One\n- Two'})
  for(const value of ['{}','invalid','{"title":"  "}','null'])assert.throws(()=>parseCommitSuggestion(value),/bruikbaar/)
})

test('local commit messages use only selected paths and fit the form',()=>{
  const files=[{path:'api/Command.cs',status:'A'},{path:'ui/Form.ts',status:'M'}]
  assert.deepEqual(localMessage(files.slice(0,1)),{title:'Voeg Command.cs toe',body:''})
  assert.equal(localMessage([{path:'old.js',status:'D'}]).title,'Verwijder old.js')
  assert.deepEqual(localMessage(files),{title:'Werk 2 bestanden bij in api, ui',body:'- api/Command.cs\n- ui/Form.ts'})
  const long=localMessage(Array(100).fill({path:'a'.repeat(500)+'/x',status:'M'}))
  assert.ok(long.title.length<=200&&long.body.length<=3500)
})

test('a late AI reply cannot overwrite typing and selection refreshes only untouched fields',async()=>{
  const elements=new Map()
  const get=key=>{
    if(!elements.has(key))elements.set(key,{value:'',isConnected:true,focus(){}})
    return elements.get(key)
  }
  const picks=[0,1].map(value=>({value,checked:true,matches:()=>false}))
  const modal={open:true,querySelector:get,querySelectorAll:key=>{
    if(key==='.commit-pick:checked')return picks.filter(p=>p.checked)
    if(key==='.commit-pick,.commit-all')return picks
    return []
  }}
  const files=['api/a','ui/b'].map(path=>({path,diff:'+x',status:'M',add:1,del:0}))
  const reply=Promise.withResolvers(),started=Promise.withResolvers()
  const panel=commitPanel({modal,context:()=>({available:true}),run:async()=>({files,remaining:[]}),
    api:()=>{started.resolve();return reply.promise},dialog(){},icon:()=>'',esc:String,btn:()=>''})
  await panel.action('open')
  await started.promise
  const title=get('#commit-title'),body=get('#commit-body')
  title.value='Eigen titel'
  title.oninput({target:title})
  reply.resolve({title:'Late AI',body:'old'})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(title.value,'Eigen titel')
  picks[1].checked=false
  picks[1].onchange()
  assert.equal(body.value,'')
  picks[1].checked=true
  picks[1].onchange()
  assert.match(body.value,/ui\/b/)
  body.value='Eigen uitleg'
  body.oninput({target:body})
  picks[0].checked=false
  picks[0].onchange()
  assert.equal(body.value,'Eigen uitleg')
  assert.equal(title.value,'Eigen titel')
})
