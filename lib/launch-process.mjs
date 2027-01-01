import {spawn,execFile} from 'node:child_process'
import {existsSync} from 'node:fs'
import {join,delimiter,isAbsolute} from 'node:path'
import {createInterface} from 'node:readline'
import {randomUUID} from 'node:crypto'
import {promisify} from 'node:util'
import {setTimeout as delay} from 'node:timers/promises'
import {connect} from 'node:net'
import http from 'node:http'
import https from 'node:https'
import {argumentsOf,cleanLog,projectName} from './launch-profile.mjs'

const win=process.platform==='win32'
const exec=promisify(execFile)
const run=async(exe,args,timeout=3000)=>(await exec(exe,args,{windowsHide:true,timeout,maxBuffer:4000000})).stdout
const pathDirs=(process.env.PATH||'').split(delimiter).filter(d=>isAbsolute(d)&&!d.startsWith('\\\\'))
function binary(name){
  if(name==='node')return process.execPath
  const path=pathDirs.map(d=>join(d,name+(win?'.exe':''))).find(p=>existsSync(p))
  if(!path)throw Error('Startprogramma niet gevonden.')
  return path
}
const runner=[join(import.meta.dirname,'../runner/TraceRunner.exe'),join(import.meta.dirname,'../runner/bin/Release/net10.0/TraceRunner.exe')].find(p=>existsSync(p))
const options={windowsHide:true,stdio:['pipe','pipe','pipe'],detached:!win}
const portOf=url=>Number(url.port)||(url.protocol==='https:'?443:80)
const dockerId=async record=>{
  const result=await run(binary('docker'),['inspect','--format','{{.Id}} {{index .Config.Labels "trace.owner"}}',record.container]).catch(()=>'')
  const [id,owner]=result.trim().split(' ')
  return owner===record.owner&&/^[0-9a-f]{64}$/.test(id)?id:null
}
export function launch(root,s,record){
  let [tool,...args]=argumentsOf(s.cmd)
  if(win&&tool==='npm'){
    const cli=pathDirs.map(d=>join(d,'node_modules/npm/bin/npm-cli.js')).find(p=>existsSync(p))
    if(!cli)throw Error('Startprogramma niet gevonden.')
    tool='node'
    args.unshift(cli)
  }
  if(tool==='docker'){
    record.owner=randomUUID()
    record.container=projectName(root)+'-'+record.owner
    args=['compose','-p',projectName(root),'-f',args[2],'run','--rm','--no-deps','--service-ports','--name',record.container,'--label','trace.owner='+record.owner,args[4]]
  }
  const exe=binary(tool)
  if(win&&!runner)throw Error('Bouw Trace opnieuw met de procesbeheerder.')
  const env={...process.env,BROWSER:'none',NO_COLOR:'1',...Object.fromEntries(s.env.split(/\s+/).filter(Boolean).map(pair=>pair.split('=')))}
  delete env.NODE_TEST_CONTEXT
  // Bind the new child to a fresh record even after a failed Docker run.
  if(tool!=='docker'){delete record.owner;delete record.container}
  const child=spawn(win?runner:exe,win?[exe,...args]:args,{...options,cwd:join(root,s.dir),env})
  record.child=child
  record.url=s.url
  record.checks=new Map()
  child.stdin.on('error',()=>{})
  const log=line=>{
    const clean=cleanLog(line)
    if(clean)record.logs=(record.logs+clean+'\n').slice(-12000)
  }
  createInterface({input:child.stdout}).on('line',line=>{
    if(!win)return log(line)
    try{
      const data=JSON.parse(line)
      if(data.pid)record.checks.get(data.pid)?.(data.owned)
      else if(data.text)log(data.text)
    }catch{}
  })
  createInterface({input:child.stderr}).on('line',log)
  record.done=new Promise(resolve=>{
    child.once('error',()=>{record.error='Startprogramma niet gevonden.';resolve()})
    child.once(win?'close':'exit',code=>{
      if(!record.stopping){
        record.error='Proces gestopt.'
        log('Exit '+code)
        if(!win)try{process.kill(-child.pid,'SIGTERM')}catch{}
      }
      resolve()
    })
  }).then(()=>{record.child=null})
}
export async function terminate(record){
  const child=record.child
  if(!child)return
  record.stopping=true
  if(record.container){
    const id=await dockerId(record)
    if(id)await run(binary('docker'),['stop','--time','2',id],6000).catch(()=>{record.error='Container niet gestopt.'})
  }
  if(win)child.stdin.end()
  else if(child.pid)try{process.kill(-child.pid,'SIGTERM')}catch{}
  await Promise.race([record.done,delay(1200,null,{ref:false})])
  if(!win&&child.pid)try{process.kill(-child.pid,'SIGKILL')}catch{}
  if(record.child===child&&child.exitCode===null)child.kill('SIGKILL')
  await record.done
  if(record.url){
    const url=new URL(record.url)
    for(let i=0;i<20&&await listening(url.hostname,portOf(url));i++)await delay(60)
    stamp=0
  }
  record.stopping=false
}

let listing,stamp=0
async function owns(record,port){
  const child=record.child
  if(!child?.pid)return false
  if(record.container){
    const id=await dockerId(record)
    return !!id&&(await run(binary('docker'),['port',id]).catch(()=>'')).split(/\r?\n/).some(l=>l.endsWith(':'+port))
  }
  if(win){
    if(!listing||Date.now()-stamp>450){
      stamp=Date.now()
      listing=run(join(process.env.SystemRoot,'System32','netstat.exe'),['-ano']).catch(()=>'')
    }
    const pids=new Set()
    for(const row of (await listing).split(/\r?\n/)){
      const [proto,addr,remote,,pid]=row.trim().split(/\s+/)
      if(proto==='TCP'&&addr?.endsWith(':'+port)&&remote?.endsWith(':0')&&Number(pid))pids.add(Number(pid))
    }
    if(!pids.size)return false
    for(const pid of pids){
      if(!await new Promise(resolve=>{
        const finish=value=>{clearTimeout(timer);record.checks.delete(pid);resolve(value)}
        const timer=setTimeout(()=>finish(false),750)
        record.checks.set(pid,finish)
        child.stdin.write(pid+'\n')
      }))return false
    }
    return true
  }
  const pids=await run('lsof',['-nP','-iTCP:'+port,'-sTCP:LISTEN','-t']).catch(()=>'')
  if(!pids.trim()||!/^[\d\s]+$/.test(pids))return false
  const groups=await run('ps',['-o','pgid=','-p',pids.trim().split(/\s+/).join(',')]).catch(()=>'')
  return groups.trim().split(/\s+/).every(id=>Number(id)===child.pid)
}
function listening(host,port){
  return new Promise(resolve=>{
    const socket=connect({host,port})
    const done=value=>{socket.destroy();resolve(value)}
    socket.setTimeout(500,()=>done(false))
    socket.once('error',()=>done(false))
    socket.once('connect',()=>done(true))
  })
}
function ready(url,marker){
  return new Promise(resolve=>{
    // Local checks never follow redirects, forward credentials or store response bodies.
    const transport=url.protocol==='https:'?https:http
    const req=transport.get(url,{agent:false,signal:AbortSignal.timeout(1400)},res=>{
      let body=''
      if(!marker||res.statusCode>=400){
        res.destroy()
        return resolve(!marker&&res.statusCode>=200&&res.statusCode<400)
      }
      res.setEncoding('utf8')
      res.on('data',chunk=>{
        body+=chunk
        if(body.includes(marker)){resolve(true);res.destroy()}
        else if(body.length>64000)res.destroy()
      })
      res.on('close',()=>resolve(false))
      res.on('error',()=>resolve(false))
    })
    req.on('error',()=>resolve(false))
  })
}
export async function probe(s,record,other){
  if(!s.url)return record.child?'process':'off'
  const url=new URL(s.url),port=portOf(url)
  if(s.path)url.pathname=s.path
  if(other(port))return 'conflict'
  if(!await listening(url.hostname,port))return record.child?'starting':'off'
  if(record.child){
    if(!await owns(record,port))return 'conflict'
    return url.protocol==='tcp:'||await ready(url,s.check)?'ready':'starting'
  }
  if(!s.check&&s.cmd!=='external')return 'conflict'
  return url.protocol==='tcp:'||await ready(url,s.check)?'external':'conflict'
}
export function openBrowser(url){
  if(!/^https?:/.test(url))throw Error('Gebruik een lokale URL met poort.')
  const [exe,args]=win?[join(process.env.SystemRoot,'System32','rundll32.exe'),['url.dll,FileProtocolHandler',url]]:
    [process.platform==='darwin'?'open':'xdg-open',[url]]
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,args,{stdio:'ignore',windowsHide:true})
    child.on('error',reject)
    child.on('spawn',()=>{child.unref();resolve()})
  })
}
