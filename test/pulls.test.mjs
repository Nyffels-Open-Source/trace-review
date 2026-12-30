import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,realpath,rm,writeFile,access} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {deflateSync} from 'node:zlib'
import {parsePull,describePull,fetchPull,pullSources,activeAzureRefs} from '../lib/pulls.mjs'
import {openPull,sourcePath} from '../lib/pull-snapshot.mjs'
import {git} from '../lib/git.mjs'
import {start} from '../engine.mjs'
import {tabName} from '../web/tabs.js'

const hub='https://github.com/acme/ledger',az='https://dev.azure.com/acme/Finance%20BE/_git/ledger'
const url=hub+'/pull/75',azureUrl=az+'/pullrequest/81'
const sha='a'.repeat(40),other='b'.repeat(40)
const ghItem={number:75,title:'Price <update>',state:'open',user:{login:'A'},base:{ref:'main',sha,repo:{full_name:'acme/ledger'}},head:{ref:'feat/price',sha:other}}
const azItem={pullRequestId:81,title:'Price',isDraft:true,createdBy:{displayName:'A'},status:'active',
  repository:{name:'ledger',project:{name:'Finance BE'}},targetRefName:'refs/heads/main',sourceRefName:'refs/heads/price',
  lastMergeSourceCommit:{commitId:other},lastMergeTargetCommit:{commitId:sha}}

test('PR addresses support both providers and common SSH remotes, and discard queries',()=>{
  assert.equal(parsePull(url+'/files?tab=changes#review').url,url)
  assert.equal(parsePull('git@github.com:acme/ledger.git',true).repoUrl,hub)
  assert.equal(parsePull('https://acme@dev.azure.com/acme/Finance%20BE/_git/ledger',true).repoUrl,az)
  assert.equal(parsePull('git@ssh.dev.azure.com:v3/acme/Finance%20BE/ledger',true).repoUrl,az)
  assert.equal(parsePull('https://acme.visualstudio.com/Finance%20BE/_git/ledger/pullrequest/81?_a=files').url,azureUrl)
  assert.equal(tabName({root:azureUrl}),'#81 · ledger')
  for(const name of ['http://github.com/acme/ledger/pull/1','https://github.com.evil/acme/ledger/pull/2',
    'https://other@github.com/acme/ledger/pull/2','https://github.com/a/%2e%2e/foo/bar/pull/1',hub+'/pull/-2',hub+'/pull/1/exec',
    'https://github.com/acme%2Fname/ledger/pull/1','file:///tmp/x','https://dev.azure.com/acme/P/_git/%2d%2dhelp'])assert.throws(()=>parsePull(name))
})

test('metadata requests are fixed read operations, validate repository and exact head, support pagination and draft state',async()=>{
  const requests=[]
  const run=async(p,args)=>{
    requests.push(args)
    const list=args.includes('list')||args.at(-1).includes('?state=open')
    const result=p==='github'?ghItem:azItem
    return list?[result]:result
  }
  assert.equal((await fetchPull(hub,{list:true,run})).rows[0].url,url)
  assert.equal((await fetchPull(url,{run})).head,other)
  assert.equal((await fetchPull(az,{list:true,page:2,run})).rows[0].draft,true)
  const p=await fetchPull(azureUrl,{run})
  assert.deepEqual([p.target,p.head,p.branch,p.base],[sha,other,'price','main'])
  assert.deepEqual(requests[0].slice(0,3),['api','--hostname','github.com'])
  assert.deepEqual(requests[2].slice(0,3),['repos','pr','list'])
  assert.equal(requests[2][requests[2].indexOf('--skip')+1],'50')
  assert.deepEqual(requests[3].slice(0,5),['repos','pr','show','--id','81'])
  assert.throws(()=>describePull(parsePull(azureUrl),{...azItem,repository:{name:'other'}}))
  await assert.rejects(fetchPull(url,{run:async()=>({...ghItem,head:{sha:'branch',ref:'x'}})}),/bron-/)
  await assert.rejects(fetchPull(hub,{run}),/volledige link/)
})

test('Azure checks active branches, respects fork identity and pins completed PRs',async()=>{
  const item=describePull(parsePull(azureUrl),azItem)
  const check=async()=>sha+'\trefs/heads/price\n'+other+'\trefs/heads/main\n'
  const actual=await activeAzureRefs(item,undefined,check)
  assert.equal(actual.head,sha)
  assert.equal(actual.target,other)
  assert.equal((await activeAzureRefs({...item,fork:true},undefined,check)).head,item.head)
  assert.equal((await activeAzureRefs({...item,status:'merged'},undefined,check)).target,item.target)
})

test('remote paths never become symlinks, executable settings or out-of-tree files',()=>{
  for(const name of ['../test','C:/file','evil\\dir','.git/config','docs/.claude/settings.json','AGENTS.md',
    'secrets.env','x/.codex/config.toml','a:NUL','a/aux.txt','file.','folder//file','f/./test.js'])assert.equal(sourcePath(name),false,name)
  assert.ok(sourcePath('src/price.ts'))
})

async function temporary(t){
  const dir=await realpath(await mkdtemp(join(tmpdir(),'trace-pull-')))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  return dir
}

// Synthetic loose objects for an isolated test repository. No commits in
// the user's repository, no checkout, no network, no remote mutations.
export function fixture(){
  const objects=new Map()
  function object(kind,contents){
    const value=Buffer.from(contents)
    const raw=Buffer.concat([Buffer.from(kind+' '+value.length+'\0'),value])
    const id=createHash('sha1').update(raw).digest('hex')
    objects.set(id,deflateSync(raw))
    return id
  }
  function revision(parent,amount,extra={}){
    const contents={'price.js':'export const price='+amount+'\n','app.js':"import {price} from './price.js'\nexport const total=price+1\n",...extra}
    const tree=object('tree',Buffer.concat(Object.keys(contents).sort().flatMap(name=>[
      Buffer.from('100644 '+name+'\0'),Buffer.from(object('blob',contents[name]),'hex')
    ])))
    const who='Fixture <fixture@example.invalid> 1700000000 +0000'
    return object('commit','tree '+tree+'\n'+(parent?'parent '+parent+'\n':'')+'author '+who+'\ncommitter '+who+'\n\nFixture\n')
  }
  const base=revision('',10),target=revision(base,10,{'only-target.txt':'target only\n'})
  const head=revision(base,11),next=revision(head,12)
  const fetch=async folder=>{
    for(const [id,bytes] of objects){
      const sub=join(folder,'objects',id.slice(0,2))
      await mkdir(sub,{recursive:true})
      await writeFile(join(sub,id.slice(2)),bytes)
    }
  }
  return {base,target,head,next,fetch}
}

test('PR diff is pinned to source vs merge base, local decisions survive refresh and a changed hunk reopens',async t=>{
  const data=await temporary(t)
  const f=fixture()
  let head=f.head,called=0
  const metadata=async link=>({...describePull(parsePull(link),ghItem),head,target:f.target})
  const pulls={data,metadata,fetch:f.fetch}
  const service=await start({dbPath:':memory:',pulls,invoke:async()=>{called++;throw Error('no agent expected')}})
  t.after(()=>service.close())
  const open=()=>service.api('open',{root:url,reviewMode:'auto',reviewProvider:'codex'})
  let doc=await open()
  assert.equal(doc.pull.anchor,f.base)
  assert.equal(doc.head,f.head)
  assert.equal(doc.scope.mode,'all')
  assert.deepEqual(doc.files.map(f=>f.path),['price.js'])
  const api=(endpoint,b={})=>service.api(endpoint,{root:doc.root,base:doc.base,branch:doc.branch,revision:doc.revision,id:doc.groups[0].id,provider:'codex',...b})
  assert.match(JSON.stringify(await api('impact')),/app.js/)
  assert.deepEqual(await api('fileBase',{hunk:doc.groups[0].ids[0]}),['export const price=10'])
  assert.deepEqual((await service.api('init',{})).recent,[])
  for(const route of ['chat','quality','tasks','perform','preview'])await assert.rejects(api(route,{edit:true,confirmed:true}),/alleen-lezen/)
  assert.equal(called,0)
  await assert.rejects(service.api('open',{root:doc.root}),/via de pull request/)
  assert.equal((await api('approve')).approved.length,1)
  doc=await open()
  assert.equal(doc.groups[0].done,true)
  await api('note',{type:'question',text:'Afronding?',hunk:doc.groups[0].ids[0],offset:0})
  assert.equal((await open()).notes.length,1)
  head=f.next
  doc=await open()
  assert.equal(doc.groups[0].done,false)
  assert.equal(doc.approved.length,0)
  assert.equal(doc.notes[0].moved,true)
  assert.match(await readFile(join(doc.root,'price.js'),'utf8'),/price=12/)
  await assert.rejects(access(join(doc.root,'only-target.txt')))
})

test('Azure review never changes the original project and has its own local review history',async t=>{
  const dir=await temporary(t),root=join(dir,'local')
  await git(dir,['init','-q',root])
  await git(root,['remote','add','origin',az])
  await writeFile(join(root,'local.js'),'my local changes')
  const before=await git(root,['status','--porcelain'])
  const sources=await pullSources(root)
  assert.equal(sources[0].url,az)
  const f=fixture()
  const metadata=async link=>({...describePull(parsePull(link),azItem),target:f.target,head:f.head})
  const [a,b]=await Promise.all([1,2].map(()=>openPull(dir,azureUrl,{metadata,fetch:f.fetch})))
  assert.equal(a.root,b.root)
  assert.equal(a.pr.anchor,f.base)
  assert.equal(await git(root,['status','--porcelain']),before)
  assert.equal(await readFile(join(root,'local.js'),'utf8'),'my local changes')
  assert.equal((await git(root,['for-each-ref'])).trim(),'')
})
