import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,realpath,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {git} from '../lib/git.mjs'
import {start} from '../engine.mjs'
import {angularRoutes,screenshotPlan} from '../lib/screenshots.mjs'
import {createScreenshots} from '../web/screenshots.js'

test('automatic snapshots use the reviewed index, follow relative styles and reject unrelated selectors',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'trace-images-')))
  const service=await start({dbPath:':memory:'})
  t.after(async()=>{service.close();await rm(root,{recursive:true,force:true})})
  const put=(name,data)=>writeFile(join(root,name),data)
  await git(root,['init','-q'])
  await put('index.html','<!doctype html><link rel="stylesheet" href="page.css"><img src="https://invalid.invalid/pic.png"><body>Review</body>')
  await put('page.css','body{background:blue}')
  await git(root,['add','index.html','page.css'])
  await put('page.css','body{background:green}')
  await put('new.html','<html><body>New</body></html>')
  const doc=await service.api('open',{root,base:':index'})
  const ctx={root,base:doc.base,branch:doc.branch,revision:doc.revision,provider:'codex'}
  const group=doc.groups.find(g=>g.paths.includes('page.css'))
  const [page]=await service.api('screenshotPlan',{...ctx,id:group.id})
  assert.equal(page.label,'index.html')
  assert.deepEqual(Object.keys(page.before.files),['index.html','page.css'])
  assert.match(Buffer.from(page.before.files['page.css'],'base64').toString(),/blue/)
  assert.match(Buffer.from(page.after.files['page.css'],'base64').toString(),/green/)
  const added=doc.groups.find(g=>g.paths.includes('new.html'))
  const [newPage]=await service.api('screenshotPlan',{...ctx,folder:'',folderIds:added.ids})
  assert.equal(newPage.before,undefined)
  assert.equal(newPage.after.page,'new.html')
  await assert.rejects(service.api('screenshotPlan',{...ctx,folder:'other',folderIds:group.ids}))
  assert.deepEqual(await screenshotPlan({pull:{}},['page.css']),[])
  await put('page.css','body{background:red}')
  await assert.rejects(service.api('screenshotPlan',{...ctx,id:group.id}),{code:'STALE_REVIEW'})
})

test('Angular lazy modules resolve literal child routes without evaluating repository code',()=>{
  const files=new Map([
    ['src/app/routes/app.routes.ts',`export const routes=[{path:'admin',loadChildren:()=>import('@app/orders/orders.router')}]`],
    ['src/app/orders/orders.router.ts',`export const routes=[{path:'orders',children:(['list','history'] as const).map(mode=>({
      path:mode,loadComponent:()=>import('./orders.page')}))},{path:':id',loadComponent:()=>import('./orders.page')}]`]
  ])
  const routes=angularRoutes('src/app/routes/app.routes.ts',files,new Set(['src/app/orders/orders.page.ts']),'src/app')
  assert.deepEqual(routes,['/admin/orders/list','/admin/orders/history'])
})

test('screenshots start only on request, deduplicate pending work and stay visible after refresh',async t=>{
  const original=globalThis.document
  t.after(()=>{globalThis.document=original})
  const el={isConnected:true,querySelector:()=>null}
  globalThis.document={querySelector:()=>el}
  const doc={root:'demo',revision:'r'},group={id:'a',paths:['view.html'],ids:['1']}
  let release
  const calls=[]
  const shots=createScreenshots({icon:()=>'',esc:s=>s,status:()=>{},api:async route=>{
    calls.push(route)
    if(route==='screenshotPlan')return [{label:'view.html',after:{}}]
    return new Promise(resolve=>{release=resolve})
  }})
  shots.load(doc,group,{isConnected:true})
  assert.match(el.innerHTML,/Screenshots aanvragen/)
  assert.deepEqual(calls,[])
  const done=shots.request()
  shots.request()
  shots.load(doc,group,null)
  shots.load(doc,group,{isConnected:true})
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(calls,['screenshotPlan','capturePage'])
  release({png:'AA=='})
  await done
  assert.match(el.innerHTML,/canvas/)
  assert.doesNotMatch(el.innerHTML,/input|upload|capturePage|removeShot/)
  shots.load(doc,group,{isConnected:true})
  assert.equal(calls.length,2)
  shots.load({...doc,revision:'unrelated'},group,{isConnected:true})
  assert.doesNotMatch(el.innerHTML,/Verouderd/)
  shots.load({...doc,revision:'new'},{...group,id:'b',ids:['2']},{isConnected:true})
  assert.match(el.innerHTML,/Verouderd/)
  assert.match(el.innerHTML,/canvas/)
  assert.match(el.innerHTML,/Screenshots vernieuwen/)
  assert.equal(calls.length,2)
  const refreshed=shots.request()
  await new Promise(resolve=>setImmediate(resolve))
  release({png:'AQ=='})
  await refreshed
  assert.doesNotMatch(el.innerHTML,/Verouderd/)
  assert.equal(calls.length,4)
})


test('one sign-in prompt per application retries protected pages, supports cancel and keeps reviews separate',async t=>{
  const original=globalThis.document
  t.after(()=>{globalThis.document=original})
  const el={isConnected:true,querySelector:()=>null}
  globalThis.document={querySelector:()=>el}
  const doc={root:'demo',revision:'r'},group={id:'a',paths:['view.html'],ids:['1']}
  const pages=['/a','/b','/c'].map((route,i)=>({label:route,after:{port:i<2?4200:5173,route}}))
  const captures=[]
  let attempts=0
  const shots=createScreenshots({icon:()=>'',esc:s=>s,status:()=>{},api:async(route,data)=>{
    if(route==='screenshotPlan')return pages
    assert.equal(data.root,doc.root)
    if(route==='previewLogin'){
      assert.equal(data.plan.port,4200)
      return ++attempts===1?{cancelled:true}:{signedIn:true}
    }
    captures.push(data.plan.route)
    return attempts===2?{png:'AA=='}:{error:'redirect'}
  }})
  shots.load(doc,group,{isConnected:true})
  await shots.request()
  assert.equal((el.innerHTML.match(/previewLogin:4200/g)||[]).length,1)
  await shots.login('9999')
  assert.equal(attempts,0)
  await shots.login('4200')
  assert.match(el.innerHTML,/Aanmelding geannuleerd/)
  assert.deepEqual(captures,['/a','/b','/c'])
  await Promise.all([shots.login('4200'),shots.login('4200')])
  assert.equal(attempts,2)
  assert.deepEqual(captures,['/a','/b','/c','/a','/b'])
  assert.doesNotMatch(el.innerHTML,/previewLogin:4200/)
  assert.match(el.innerHTML,/previewLogin:5173/)
})

test('folder navigation, filters and new files never initiate a capture',async t=>{
  const original=globalThis.document
  t.after(()=>{globalThis.document=original})
  const el={isConnected:true,querySelector:()=>null}
  let panel=null
  globalThis.document={querySelector:()=>panel}
  const doc={root:'demo',revision:'a'},group={folder:'',id:'folder:',paths:['a.html'],ids:['1']}
  const calls=[]
  const shots=createScreenshots({icon:()=>'',esc:s=>s,status:()=>{},api:async route=>{
    calls.push(route)
    return route==='screenshotPlan'?[{label:'a.html',after:{}}]:{png:'AA=='}
  }})
  shots.load(doc,group,{isConnected:true},false)
  await new Promise(resolve=>setTimeout(resolve,800))
  assert.deepEqual(calls,[])
  panel=el
  shots.load(doc,group,{isConnected:true},false)
  assert.deepEqual(calls,[])
  await shots.request()
  shots.load(doc,group,{isConnected:true},false,'a.html')
  assert.match(el.innerHTML,/Screenshots aanvragen/)
  shots.load({...doc,revision:'b'},{...group,paths:['a.html','b.html'],ids:['1','2']},{isConnected:true},false)
  assert.match(el.innerHTML,/Verouderd/)
  assert.match(el.innerHTML,/canvas/)
  assert.deepEqual(calls,['screenshotPlan','capturePage'])
})
