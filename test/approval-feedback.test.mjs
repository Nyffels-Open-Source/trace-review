import test from 'node:test'
import assert from 'node:assert/strict'
import {withApprovalFeedback} from '../web/approval.js'

function control(act,disabled=false){
  const attributes=new Map([['title','Hint']])
  return {
    dataset:{act},disabled,offsetWidth:180,style:{minWidth:''},innerHTML:'<svg></svg> Goedkeuren',
    set textContent(value){this.innerHTML=value},
    getAttribute:key=>attributes.get(key)??null,
    setAttribute:(key,value)=>attributes.set(key,value),
    removeAttribute:key=>attributes.delete(key)
  }
}

test('approval gives immediate feedback, locks duplicate actions and confirms before advancing',async()=>{
  const buttons=['approve','next','hunk:abc','acceptExplanation:all'].map(act=>control(act))
  const [approve,,,inline]=buttons
  const gate=Promise.withResolvers()
  const operation=withApprovalFeedback({querySelectorAll:()=>buttons},undefined,false,()=>gate.promise)
  assert.ok(buttons.every(b=>b.disabled))
  assert.equal(approve.innerHTML,'Goedkeuren…')
  assert.equal(inline.getAttribute('aria-busy'),'true')
  assert.equal(approve.style.minWidth,'180px')
  gate.resolve('updated')
  await Promise.resolve()
  assert.equal(approve.dataset.approval,'done')
  assert.equal(approve.innerHTML,'Goedgekeurd')
  assert.equal(await operation,'updated')
  assert.ok(buttons.every(b=>!b.disabled))
  assert.equal(approve.dataset.approval,undefined)
})

test('a failed request restores captions, enabled states and accessible labels',async()=>{
  const hunk=control('hunk:abc'),next=control('next',true)
  const original=hunk.innerHTML
  await assert.rejects(withApprovalFeedback({querySelectorAll:()=>[hunk,next]},'abc',true,async()=>{
    assert.equal(hunk.innerHTML,'Heropenen…')
    throw Error('stale')
  }),/stale/)
  assert.equal(hunk.innerHTML,original)
  assert.equal(hunk.disabled,false)
  assert.equal(next.disabled,true)
  assert.equal(hunk.getAttribute('aria-busy'),null)
  assert.equal(hunk.getAttribute('aria-label'),null)
  assert.equal(hunk.getAttribute('title'),'Hint')
})
