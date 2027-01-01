import test from 'node:test'
import assert from 'node:assert/strict'
import {withApprovalFeedback,reviewOptions,remainingReviewItems} from '../web/approval.js'

test('skipping the last visible pending item ends the pass without approving it',()=>{
  const groups=[{id:'one'},{id:'two'},{id:'done',done:true},{id:'hidden'},{id:'blocked',blocked:true}]
  const skipped=new Set(['two'])
  const remaining=()=>remainingReviewItems(groups,[0,1,2,4],skipped)
  assert.deepEqual(remaining(),[0])
  skipped.add('one')
  assert.deepEqual(remaining(),[])
  skipped.clear()
  assert.deepEqual(remaining(),[0,1])
})

test('only confirmable changes offer staging and review prompts escape filenames',()=>{
  const render=review=>reviewOptions(review,s=>s.replaceAll('<','&lt;'),(action,label)=>action+' '+label)
  const sensitive=render({files:[{path:'<demo>.js',reason:'secret'}],token:null})
  assert.match(sensitive,/&lt;demo>/)
  assert.doesNotMatch(sensitive,/stageReviewed|<demo>/)
  assert.match(sensitive,/reviewOnly Goedkeuren zonder stagen/)
  assert.match(sensitive,/next Overslaan/)
  const rename=render({files:[{path:'new.js',from:'old.js',reason:'rename'}],token:'confirmed'})
  assert.match(rename,/old.js → new.js/)
  assert.match(rename,/stageReviewed Toch goedkeuren en stagen/)
})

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

test('file approval locks the whole footer and only marks the file button as pending',async()=>{
  const file=control('approveFile'),block=control('approve'),other=control('hunk:abc')
  const controls=[file,block,other]
  await withApprovalFeedback({querySelectorAll:()=>controls},undefined,false,async()=>{
    assert.ok(controls.every(button=>button.disabled))
    assert.equal(file.dataset.approval,'pending')
    assert.equal(block.dataset.approval,undefined)
    assert.equal(other.dataset.approval,undefined)
  },true)
  assert.ok(controls.every(button=>!button.disabled))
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
