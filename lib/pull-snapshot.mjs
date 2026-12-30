import {execFile} from 'node:child_process'
import {join,dirname,resolve,relative,isAbsolute,sep} from 'node:path'
import {mkdir,mkdtemp,realpath,readFile,writeFile,rename,rm} from 'node:fs/promises'
import {git,hash,sensitive} from './git.mjs'
import {parsePull,fetchPull} from './pulls.mjs'

const pending=new Map()
const valid=id=>typeof id==='string'&&/^[a-f0-9]{40}$/.test(id)
const stopped='Ophalen van pull requests gestopt of verlopen.'
const unreachable='Git kon de PR-versies niet ophalen. Controleer je Git-toegang tot de repository en vernieuw de pull request.'
const invalid='De opgehaalde versie komt niet overeen met de pull request. Vernieuw de review.'
const childOf=(root,file)=>{
  const path=relative(root,file)
  return path&&path!=='..'&&!path.startsWith('..'+sep)&&!isAbsolute(path)
}
export function sourcePath(path){
  // Never create hooks, submodules, links, local agent settings or instructions
  // from a remote tree. The commit-to-commit diff can still show those files.
  return !sensitive(path)&&!/[\\:\x00-\x1f<>|?*"]/.test(path)&&
    path.split('/').every(p=>!!p&&!p.startsWith('.')&&!/[ .]$/.test(p)&&
      !/^(?:con|nul|aux|prn|com\d|lpt\d)(?:\.|$)|^(?:agents|claude|gemini)\.md$/i.test(p))
}

async function download(repo,pr,depth,signal){
  const opts={timeout:180000,signal,env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never',GIT_NO_LAZY_FETCH:'1'}}
  const args=['-c','core.hooksPath=disabled-hooks','-c','protocol.allow=never','-c','protocol.https.allow=always',
    'fetch','--no-auto-maintenance','--no-recurse-submodules','--no-write-fetch-head','--no-tags','--depth='+depth,pr.repoUrl]
  const dest=id=>':refs/trace/'+id
  try{
    await git(repo,[...args,...[...new Set([pr.target,pr.head])].map(id=>id+dest(id))],opts)
  }catch{
    if(signal?.aborted)throw Error(stopped)
    // Some hosts advertise branch names only. Check both resulting objects
    // against the server's metadata before using either of them.
    const source=pr.provider==='github'?'refs/pull/'+pr.number+'/head':'refs/heads/'+pr.branch
    const target='refs/heads/'+pr.base
    try{
      for(const ref of [source,target])await git(repo,['check-ref-format',ref])
      await git(repo,[...args,'+'+source+':refs/trace/source','+'+target+':refs/trace/target'],opts)
    }catch{throw Error(signal?.aborted?stopped:unreachable)}
    const actual=(await git(repo,['rev-parse','refs/trace/source','refs/trace/target'])).trim().split(/\s+/)
    if(actual[0]!==pr.head||actual[1]!==pr.target)throw Error(invalid)
  }
}

function blobs(repo,rows){
  return new Promise((ok,fail)=>{
    const task=execFile('git',['--no-pager','--no-replace-objects','cat-file','--batch'],{
      cwd:repo,encoding:'buffer',windowsHide:true,timeout:40000,maxBuffer:20*1024*1024,
      env:{...process.env,GIT_NO_LAZY_FETCH:'1'}
    },(e,data)=>e?fail(Error(invalid)):ok(data))
    task.stdin.on('error',()=>{})
    task.stdin.end(rows.map(r=>r.id+'\n').join(''))
  })
}

async function materialize(root,pr,signal){
  const changed=new Set((await git(root,['diff','--no-ext-diff','--name-only','-z',pr.anchor,pr.head,'--'])).split('\0'))
  const listing=await git(root,['ls-tree','-rzl','--full-tree',pr.head])
  let bytes=0,partial=false
  const files=[]
  for(const entry of listing.split('\0')){
    const match=/^100(?:644|755) blob ([a-f0-9]{40}) +([0-9]+)\t(.+)$/.exec(entry)
    if(!match)continue
    const [,id,size,path]=match
    if(!sourcePath(path)||Number(size)>1048576||path.includes('\uFFFD'))continue
    if(!changed.has(path)&&!/\.(?:cs|[cm]?[jt]sx?|py|php|java|rs|go|vue|svelte|rb|kt|html|sql|cpp|h|swift|razor|cshtml|css|scss|json|xml|ya?ml|csproj|fs|vb|md)$/i.test(path))continue
    const file=resolve(root,path)
    if(!childOf(root,file))continue
    files.push({id,size:Number(size),path,file})
  }
  files.sort((a,b)=>Number(changed.has(b.path))-Number(changed.has(a.path)))
  let batch=[],length=0,count=0
  async function write(){
    if(!batch.length)return
    if(signal?.aborted)throw Error(stopped)
    const data=await blobs(root,batch)
    let offset=0
    const items=batch.map(({id,size,file})=>{
      const end=data.indexOf(10,offset)
      if(end<0||data.toString('ascii',offset,end)!==id+' blob '+size)throw Error(invalid)
      const content=data.subarray(end+1,end+1+size)
      offset=end+2+size
      if(content.length!==size||data[offset-1]!==10)throw Error(invalid)
      return {file,content}
    })
    for(let i=0;i<items.length;i+=20){
      await Promise.all(items.slice(i,i+20).map(async({file,content})=>{
        if(content.includes(0))return
        try{
          await mkdir(dirname(file),{recursive:true})
          await writeFile(file,content,{flag:'wx'})
        }catch(e){if(!['EEXIST','ENAMETOOLONG','EINVAL','ENOTDIR'].includes(e.code))throw e;partial=true}
      }))
    }
    length=0;batch=[]
  }
  for(const row of files){
    if(bytes+row.size>160*1024*1024||count>=12000){partial=true;break}
    if(batch.length>=320||length+row.size>12*1024*1024)await write()
    batch.push(row);bytes+=row.size;length+=row.size;count++
  }
  await write()
  return partial
}

async function prepare(folder,pr,fetch,signal){
  const repo=join(folder,'objects.git')
  const target=join(folder,hash([pr.url,pr.head,pr.target]))
  const ready=async()=>{
    try{
      const meta=JSON.parse(await readFile(join(target,'.git','trace-pull.json'),'utf8'))
      if(meta.head===pr.head&&meta.target===pr.target&&valid(meta.anchor))return {root:await realpath(target),pr:{...pr,anchor:meta.anchor,partial:meta.partial}}
    }catch{/* First visit to this snapshot. */}
  }
  const cached=await ready()
  if(cached)return cached
  await mkdir(repo,{recursive:true})
  await git(repo,['init','-q','--bare','--template='])
  let anchor
  for(const depth of [64,512,4096]){
    if(signal?.aborted)throw Error(stopped)
    await fetch(repo,pr,depth,signal)
    anchor=(await git(repo,['merge-base','--all',pr.target,pr.head]).catch(()=>'')).trim()
    if(valid(anchor))break
  }
  if(!valid(anchor))throw Error('Geen eenduidige gezamenlijke Git-basis gevonden voor deze pull request.')
  const temp=await mkdtemp(join(folder,'loading-'))
  let moved=false
  try{
    await git(temp,['init','-q','--template='])
    const alternate=join(repo,'objects').replaceAll('\\','/')
    await writeFile(join(temp,'.git','objects','info','alternates'),alternate+'\n')
    await git(temp,['-c','core.hooksPath=disabled-hooks','update-ref','--no-deref','HEAD',pr.head])
    await git(temp,['-c','core.hooksPath=disabled-hooks','-c','core.protectNTFS=true','read-tree',pr.head])
    const partial=await materialize(temp,{...pr,anchor},signal)
    await writeFile(join(temp,'.git','trace-pull.json'),JSON.stringify({head:pr.head,target:pr.target,anchor,partial}))
    if(signal?.aborted)throw Error(stopped)
    try{await rename(temp,target);moved=true}
    catch(e){if(!await ready())throw e}
    return await ready()||Promise.reject(Error(invalid))
  }finally{
    if(!moved&&childOf(folder,temp))await rm(temp,{recursive:true,force:true}).catch(()=>{})
  }
}

// Reuse objects within a repository. Never fetch, checkout or set references
// in the user's own Git repository, including when its worktree is dirty.
export async function openPull(data,url,{metadata=fetchPull,fetch=download,signal}={}){
  const ref=parsePull(url)
  if(!ref.number)throw Error('Plak de volledige link naar een pull request.')
  const pr=await metadata(ref.url,{signal})
  if(pr.url!==ref.url||pr.repoUrl!==ref.repoUrl||!valid(pr.head)||!valid(pr.target))throw Error(invalid)
  const folder=join(data,'PullRequests',hash(ref.repoUrl.toLowerCase()))
  const previous=pending.get(folder)
  const work=Promise.resolve(previous).catch(()=>{}).then(()=>prepare(folder,pr,fetch,signal))
  pending.set(folder,work)
  try{return await work}finally{if(pending.get(folder)===work)pending.delete(folder)}
}
