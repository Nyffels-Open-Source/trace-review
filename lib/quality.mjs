import {spawn,execFile} from 'node:child_process'
import {readFile,mkdtemp,rm,mkdir} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {git,safePath,sensitive} from './git.mjs'

const windows=process.platform==='win32'
const label=(dir,command)=>(dir==='.'?'':dir+'  /  ')+command
export async function qualityTasks(root,related=[]){
  const paths=(await git(root,['ls-files','--cached','--others','--exclude-standard','-z'])).split('\0')
    .filter(p=>p&&!sensitive(p)&&!/(^|\/)(?:node_modules|obj|bin|dist|vendor|coverage|build)\//.test(p))
  const tasks=[]
  const add=(dir,exe,args,display)=>tasks.push({dir,exe,args,label:label(dir,display)})
  for(const path of related.slice(0,30)){
    if(!paths.includes(path)||!await safePath(root,path))continue
    const arg='./'+path
    if(/\.(test|spec)\.[cm]?[jt]s$/i.test(path)){
      add('.',process.execPath,['--test',arg],'node --test '+arg)
    }else if(/(^|\/)(test_\w+|\w+_test)\.py$/.test(path)){
      add('.','python',['-m','pytest','-q',arg],'python -m pytest -q '+arg)
    }else if(path.endsWith('.cs')){
      const proj=paths.filter(p=>/\.csproj$/i.test(p)&&(dirname(p)==='.'||path.startsWith(dirname(p).replaceAll('\\','/')+'/')))
        .sort((a,b)=>dirname(b).length-dirname(a).length)[0]
      if(!proj||!await safePath(root,proj))continue
      add('.','dotnet',['test','./'+proj,'--nologo'],'dotnet test '+proj)
    }else continue
    tasks.at(-1).target=path
  }
  const solutions=paths.filter(p=>/\.slnx?$/i.test(p))
  const dotnet=solutions.length?solutions:paths.filter(p=>/\.csproj$/i.test(p))
  for(const file of dotnet.slice(0,20)){
    if(!await safePath(root,file))continue
    for(const action of ['test','build']){
      if(action==='test'&&!solutions.length&&!/test|spec/i.test(file))continue
      add('.','dotnet',[action,'./'+file,'--nologo'],'dotnet '+action+' '+file)
    }
  }
  for(const p of paths.filter(p=>/(^|\/)package\.json$/.test(p)).slice(0,25)){
    const info=await safePath(root,p)
    if(!info||info.size>300000)continue
    let scripts
    try{scripts=JSON.parse(await readFile(info.file,'utf8')).scripts}catch{continue}
    const dir=dirname(p)
    for(const name of ['test','build','lint','typecheck']){
      const command=scripts?.[name]
      if(typeof command!=='string'||/no test specified/i.test(command))continue
      const value='npm run '+name
      if(windows)add(dir,join(process.env.SystemRoot,'System32','cmd.exe'),['/d','/s','/c',value],value)
      else add(dir,'npm',['run',name],value)
    }
  }
  if(paths.some(p=>/\.(test|spec)\.[cm]?js$/i.test(p)))add('.',process.execPath,['--test'],'node --test')
  if(paths.some(p=>/(^|\/)(test_\w+|\w+_test)\.py$/.test(p)))add('.','python',['-m','pytest','-q'],'python -m pytest -q')
  const seen=new Set()
  return tasks.filter(t=>!seen.has(t.label)&&seen.add(t.label))
}
const filterOutput=text=>text.replace(/\x1b\[[\d;]*m/g,'').split(/\r?\n/).filter(s=>!/(?:token|authorization|password|api[-_]?key|secret|connectionstring|private key)/i.test(s)).join('\n').slice(-6500)
export async function execute(root,task,signal){
  if(signal.aborted)throw Error('Controle gestopt.')
  const cwd=join(root,task.dir),start=Date.now()
  return new Promise(resolve=>{
    let log='',timed=false
    const env={...process.env,CI:'true',NO_COLOR:'1',DOTNET_NOLOGO:'1'}
    delete env.NODE_TEST_CONTEXT
    const child=spawn(task.exe,task.args,{cwd,windowsHide:true,stdio:['ignore','pipe','pipe'],shell:false,env})
    const stop=()=>{
      if(child.exitCode!==null||!child.pid)return
      if(windows)execFile(join(process.env.SystemRoot,'System32','taskkill.exe'),['/T','/F','/PID',String(child.pid)],{windowsHide:true},()=>{})
      else child.kill()
    }
    const timer=setTimeout(()=>{timed=true;stop()},300000)
    signal.addEventListener('abort',stop,{once:true})
    const write=chunk=>{log=(log+chunk).slice(-18000)}
    child.stdout.on('data',write);child.stderr.on('data',write)
    child.on('error',e=>write(e.message))
    child.on('close',code=>{
      signal.removeEventListener('abort',stop);clearTimeout(timer)
      const output=filterOutput(log)
      const state=signal.aborted?'stopped':timed?'timeout':/no tests? (?:found|available)|tests?\s+0\b|0 tests? collected|could not find ['"]|recursive call to node:test/i.test(output)?'unavailable':
        code===0?'pass':code===null||/MODULE_NOT_FOUND|Cannot find (?:package|module)|not recognized|not installed|ENOENT|NETSDK1004/i.test(output)?'unavailable':'fail'
      resolve({state,code,output,ms:Date.now()-start})
    })
  })
}

// Build a separate baseline with a temporary index. Never switch branches,
// reset the user's files, link dependency directories or export named secrets.
async function exportBase(doc,temp){
  const work=join(temp,'baseline')
  await mkdir(work)
  const env={...process.env,GIT_INDEX_FILE:join(temp,'trace-index'),GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}
  if(doc.base===':index')delete env.GIT_INDEX_FILE
  else{
    if(!doc.baseSha)throw Error('Geen Git-basis beschikbaar.')
    await git(doc.root,['read-tree',doc.baseSha],{env})
  }
  const paths=(await git(doc.root,['ls-files','--stage','-z'],{env})).split('\0').filter(l=>/^100(?:644|755) /.test(l))
    .map(l=>l.slice(l.indexOf('\t')+1)).filter(p=>!sensitive(p))
  if(!paths.length)throw Error('De basis bevat geen leesbare bestanden.')
  const prefix=work.replaceAll('\\','/')+'/'
  await new Promise((ok,fail)=>{
    const child=spawn('git',['--no-optional-locks','checkout-index','-z','--stdin','--prefix='+prefix],{cwd:doc.root,env,windowsHide:true,stdio:['pipe','ignore','pipe']})
    let error=''
    child.stderr.on('data',chunk=>{error=(error+chunk).slice(-500)})
    child.on('error',fail)
    child.on('close',code=>code===0?ok():fail(Error(error||'Basis exporteren mislukt.')))
    child.stdin.on('error',()=>{})
    child.stdin.end(paths.join('\0')+'\0')
  })
  return work
}
export async function checkQuality(doc,task,compare,signal){
  const result={label:task.label,revision:doc.revision,time:Date.now(),base:doc.base,target:task.target}
  if(compare){
    const temp=await mkdtemp(join(tmpdir(),'trace-baseline-'))
    try{
      const baseline=await exportBase(doc,temp)
      result.before=await execute(baseline,task,signal)
    }catch(error){result.before={state:'unavailable',output:filterOutput(error.message)}}
    finally{await rm(temp,{recursive:true,force:true})}
  }
  if(signal.aborted)throw Error('Controle gestopt.')
  result.after=await execute(doc.root,task,signal)
  const before=result.before?.state,after=result.after.state
  result.delta=before==='pass'&&after==='fail'?'new':before==='fail'&&after==='pass'?'fixed':
    before==='fail'&&after==='fail'?'both':before==='pass'&&after==='pass'?'stable':'unknown'
  return result
}
