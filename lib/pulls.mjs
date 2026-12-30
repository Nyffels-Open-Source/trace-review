import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {existsSync} from 'node:fs'
import {git,inspect} from './git.mjs'

const cli=promisify(execFile)
const github='github.com',azure='dev.azure.com'
const invalid='Gebruik een geldige link naar GitHub of Azure DevOps.'
const noAccess='De pull request is niet beschikbaar. Controleer het project, het nummer en je toegang.'
const bad=()=>{throw Error(invalid)}
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase()
const hashRE=/^[a-f0-9]{40}$/
const nameRE=/^[\p{L}\p{N}_.][\p{L}\p{N}_.() -]{0,198}$/u
const numRE=/^[1-9]\d{0,9}$/
const urlPart=s=>encodeURIComponent(s)
const clean=text=>typeof text==='string'?text.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,320):''

// Remotes are hints only. Never pass a pasted URL, username, query string,
// SSH command or a server-supplied clone URL directly to a subprocess.
export function parsePull(input,remote=false){
  if(typeof input!=='string'||input.length>2048||/[\x00-\x1f\\]/.test(input))bad()
  let raw=input.trim()
  if(remote)raw=raw.replace(/^git@(github\.com|ssh\.dev\.azure\.com):/i,'ssh://git@$1/')
  let u
  try{u=new URL(raw)}catch{bad()}
  if(u.port||u.password||!remote&&u.username||u.protocol!=='https:'&&!(remote&&u.protocol==='ssh:'))bad()
  if(/\/(?:\.|%2e){1,2}(?:\/|$)/i.test(raw))bad()
  const host=u.hostname
  let parts
  try{parts=u.pathname.replace(/^\/|\/$/g,'').split('/').map(decodeURIComponent)}catch{bad()}
  if(parts.some(p=>!nameRE.test(p)||p==='.'||p==='..'||p.trim()!==p))bad()
  let provider,repo,org,project,id,repoUrl
  if(host===github){
    if(![2,4,5].includes(parts.length)||parts.length>2&&parts[2]!=='pull'||parts[4]&&!['files','commits','checks','changes'].includes(parts[4]))bad()
    ;[org,repo,,id]=parts
    if(!/^[a-z0-9][a-z0-9-]*$/i.test(org)||!/^[a-z0-9_.-]+$/i.test(repo))bad()
    repo=repo.replace(/\.git$/i,'')
    provider='github'
    repoUrl='https://github.com/'+org+'/'+repo
  }else{
    if(host==='ssh.dev.azure.com'&&remote&&parts[0]==='v3'&&parts.length===4)parts=[parts[1],parts[2],'_git',parts[3]]
    else if(/^[a-z0-9-]+\.visualstudio\.com$/.test(host)){
      if(parts[0]==='DefaultCollection')parts.shift()
      parts.unshift(host.split('.')[0])
    }else if(host!==azure)bad()
    if(parts.length<3)bad()
    if(parts[1]==='_git')parts.splice(1,0,parts[2])
    if(![4,6].includes(parts.length)||parts[2]!=='_git'||parts.length===6&&!same(parts[4],'pullrequest'))bad()
    ;[org,project,,repo,,id]=parts
    if(!/^[a-z0-9][a-z0-9-]*$/i.test(org))bad()
    provider='azure'
    repoUrl='https://dev.azure.com/'+org+'/'+urlPart(project)+'/_git/'+urlPart(repo)
  }
  if(!repo||repo==='.'||repo==='..'||!project&&provider==='azure'||id&&!numRE.test(id))bad()
  const prefix=provider==='github'?'/pull/':'/pullrequest/'
  return {provider,org,project,repo,repoUrl,number:id?Number(id):undefined,url:id?repoUrl+prefix+id:repoUrl}
}

export async function pullSources(root){
  if(!root)return []
  const repo=await inspect(root)
  const urls=await git(repo.root,['remote','-v'])
  const sources=new Map()
  for(const row of urls.split(/\r?\n/)){
    const parts=row.match(/^(\S+)\s+(.+)\s+\(fetch\)$/)
    if(!parts)continue
    try{
      const meta=parsePull(parts[2],true)
      sources.set(meta.repoUrl.toLowerCase(),{url:meta.repoUrl,provider:meta.provider,name:meta.org+'/'+meta.repo,origin:parts[1]==='origin'})
    }catch{/* Unsupported hosts stay local. */}
  }
  return [...sources.values()].sort((a,b)=>Number(b.origin)-Number(a.origin))
}

async function request(provider,args,signal){
  let binary=provider==='azure'?'az':'gh'
  if(process.platform==='win32'&&provider==='azure'){
    // Use the entry point of the official MSI directly. No cmd.exe shell.
    const paths=[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean)
    const py=paths.map(root=>join(root,'Microsoft SDKs','Azure','CLI2','python.exe')).find(f=>existsSync(f))
    if(!py)throw Error('Installeer Azure CLI met de Azure DevOps-extensie.')
    binary=py
    args=['-IBm','azure.cli',...args]
  }
  try{
    const {stdout}=await cli(binary,args,{cwd:homedir(),timeout:65000,signal,windowsHide:true,maxBuffer:32*1024*1024,
      env:{...process.env,GH_PROMPT_DISABLED:'1',GH_NO_UPDATE_NOTIFIER:'1',AZURE_EXTENSION_USE_DYNAMIC_INSTALL:'no',AZURE_CORE_COLLECT_TELEMETRY:'no',PYTHONIOENCODING:'utf-8'}})
    return JSON.parse(stdout)
  }catch(e){
    if(e.killed||signal?.aborted)throw Error('Ophalen van pull requests gestopt of verlopen.')
    if(/404|not found|does not exist|TF401180|TF401019/i.test(e.stderr||''))throw Error(noAccess)
    if(provider==='azure')throw Error('Azure DevOps is niet bereikbaar. Controleer de Azure DevOps-extensie, je toegang en je aanmelding met az login.')
    throw Error('GitHub is niet bereikbaar. Controleer je toegang en je aanmelding met gh auth login.')
  }
}

export function describePull(ref,item){
  const gh=ref.provider==='github'
  const number=gh?item?.number:item?.pullRequestId
  const repository=gh?item?.base?.repo:item?.repository
  if(!numRE.test(String(number))||ref.number&&Number(number)!==ref.number||
      !(gh?same(repository?.full_name,ref.org+'/'+ref.repo):
        (same(repository?.name,ref.repo)||same(repository?.id,ref.repo))&&
        (same(repository?.project?.name,ref.project)||same(repository?.project?.id,ref.project))))throw Error(noAccess)
  const head=gh?item.head?.sha:item.lastMergeSourceCommit?.commitId
  const target=gh?item.base.sha:item.lastMergeTargetCommit?.commitId
  const branch=clean(gh?item.head?.ref:item.sourceRefName).replace(/^refs\/heads\//,'')
  const base=clean(gh?item.base.ref:item.targetRefName).replace(/^refs\/heads\//,'')
  const draft=gh?item.draft:item.isDraft
  const status=gh?(item.merged||item.merged_at?'merged':item.state):
    ({completed:'merged',abandoned:'closed',active:'open'}[item.status]||'open')
  return {...ref,number:Number(number),url:ref.repoUrl+(gh?'/pull/':'/pullrequest/')+number,
    title:clean(item.title),author:clean(gh?item.user?.login:item.createdBy?.displayName),
    branch,base,status,draft:!!draft,fork:!!item.forkSource,head,target,date:gh?item.updated_at:item.creationDate}
}

// Azure's lastMerge* fields are the commits from the last merge attempt.
// In particular, the target branch can move without another merge attempt.
export async function activeAzureRefs(pull,signal,read=git){
  if(pull.provider!=='azure'||pull.status!=='open')return pull
  const source='refs/heads/'+pull.branch,target='refs/heads/'+pull.base
  const refs=pull.fork?[target]:[source,target]
  if(refs.some(s=>/[\s\\*?[\]]/.test(s)))throw Error(noAccess)
  let output
  try{
    output=await read(homedir(),['-c','protocol.allow=never','-c','protocol.https.allow=always',
      'ls-remote','--heads',pull.repoUrl,...refs],{signal,timeout:40000,env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never'}})
  }catch{throw Error('Git kon de PR-versies niet ophalen. Controleer je Git-toegang tot de repository en vernieuw de pull request.')}
  const tips=new Map(output.trim().split(/\r?\n/).map(line=>line.split('\t').reverse()))
  return {...pull,head:pull.fork?pull.head:tips.get(source),target:tips.get(target)}
}

export async function fetchPull(url,{list=false,page=1,run=request,signal}={}){
  const ref=parsePull(url),gh=ref.provider==='github',limit=50
  if(!Number.isSafeInteger(page)||page<1||page>1000)bad()
  if(!list&&!ref.number)throw Error('Plak de volledige link naar een pull request.')
  const args=gh?['api','--hostname','github.com','repos/'+ref.org+'/'+ref.repo+'/pulls'+(list?'?state=open&per_page='+limit+'&page='+page:'/'+ref.number)]:
    ['repos','pr',...(list?['list','--repository',ref.repo,'--project',ref.project,'--status','active','--top',String(limit),'--skip',String(limit*(page-1))]:
      ['show','--id',String(ref.number)]),'--org','https://dev.azure.com/'+ref.org,'--detect','false','--only-show-errors','--output','json']
  const result=await run(ref.provider,args,signal)
  if(list){
    if(!Array.isArray(result))throw Error(noAccess)
    const rows=result.map(item=>describePull({...ref,number:undefined},item)).filter(row=>row.status==='open')
    return {rows,more:result.length===limit}
  }
  const detail=describePull(ref,result)
  const pull=run===request?await activeAzureRefs(detail,signal):detail
  if(!hashRE.test(pull.head)||!hashRE.test(pull.target)||!pull.branch||!pull.base)throw Error('De bron- of doelversie is nog niet beschikbaar. Vernieuw de pull request over enkele ogenblikken.')
  return pull
}
