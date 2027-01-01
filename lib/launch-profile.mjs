import {readFile,realpath} from 'node:fs/promises'
import {basename,dirname,join,resolve,relative,isAbsolute} from 'node:path'
import {git,hash,safePath,sensitive} from './git.mjs'

const secret=/token|passwd|password|authorization|cookie|secret|api[-_]?key|private.key|credential|connectionstring|bearer\s|:\/\/[^/\s]+@|[A-Za-z0-9_=-]{45,}/i
export const cleanLog=s=>String(s).replace(/\x1b\[[\d;]*m/g,'').split(/\r?\n/).filter(l=>!secret.test(l)&&!/\b\w+\s*=|[?&]\w+=/.test(l)).map(l=>l.slice(0,600)).join('\n').slice(-12000)
export const projectName=root=>'trace-'+hash(root).slice(0,10)
export const blank=()=>({name:'',dir:'.',cmd:'',url:'',path:'',check:'',depends:'',env:''})
const valid=(ok,message='Controleer de startinstellingen.')=>{if(!ok)throw Error(message)}
export function localURL(s){
  if(!s)return
  valid(/^(https?|tcp):\/\/(localhost|127\.0\.0\.1):[0-9]{1,5}(?:\/[\w./%-]*)?$/.test(s),'Gebruik een lokale URL met poort.')
  const url=new URL(s)
  valid(Number(url.port)>0)
  return url
}
const json=s=>{try{return JSON.parse(s.replace(/^\uFEFF/,''))}catch{return {}}}
const quote=s=>s.includes(' ')?'"'+s+'"':s
const local=s=>String(s).match(/http:\/\/(?:localhost|127\.0\.0\.1):\d{1,5}\b/)?.[0]||String(s).match(/https?:\/\/(?:localhost|127\.0\.0\.1):\d{1,5}\b/)?.[0]||''
function angularPort(text){
  const projects=Object.values(json(text||'')?.projects||{})
  const ports=projects.map(p=>(p?.architect||p?.targets)?.serve?.options?.port).filter(Number.isInteger)
  return ports.length===1?String(ports[0]):'4200'
}
const commandFiles=/(^|\/)((?:server|app|index)\.[cm]?js|package\.json|angular\.json|[^/]+\.csproj|Properties\/launchSettings\.json|\.vscode\/launch\.json|Makefile|(?:docker-)?compose(?:[.-][\w-]+)?\.ya?ml|(?:start|run|serve|dev)[\w.-]*\.ps1|README\.md)$/i

export async function discover(root){
  const paths=(await git(root,['ls-files','--cached','--others','--exclude-standard','-z'])).split('\0')
    .filter(p=>commandFiles.test(p)&&(!/\.[cm]?js$/i.test(p)||p.split('/').length<5)&&!sensitive(p)&&!/(^|\/)(node_modules|obj|bin|dist|vendor|coverage|build|\.git)\//i.test(p)).sort()
  valid(paths.length<=350,'Te veel startbestanden. Kies een kleinere werkmap.')
  const sources=new Map(),fingerprints=[]
  for(const path of paths){
    const info=await safePath(root,path)
    if(!info||info.size>800000){
      if(/\.[cm]?js$/i.test(path))continue
      valid(/README\.md$/i.test(path)||!info,'Startbestand niet gevonden of niet toegestaan.')
      continue
    }
    const text=await readFile(info.file,'utf8')
    sources.set(path,text)
    if(!/README\.md$|\.[cm]?js$/i.test(path))fingerprints.push([path,hash(text)])
  }
  const options=[]
  const add=(dir,cmd,url='',label='',detail='')=>{
    if(options.length>=80||secret.test(cmd+' '+dir+' '+label)||/[\r\n]/.test(cmd+dir+label))return
    const name=(label||basename(dir==='.'?root:dir)).replace(/[^\p{L}\d._ -]/gu,'-').slice(0,52)||'App'
    options.push({...blank(),name,dir,cmd,url,detail:secret.test(detail)?'•••':detail.slice(0,240)})
  }
  const hints=[]
  for(const [path,text] of sources){
    const dir=dirname(path),file=basename(path),prefix=dir==='.'?'':dir+'/'
    if(file==='package.json'){
      const scripts=json(text)?.scripts||{}
      for(const name of ['dev','start','serve']){
        const script=scripts[name]
        if(typeof script!=='string')continue
        const angular=sources.has(prefix+'angular.json')||/\bng serve\b/.test(script)
        const port=script.match(/(?:--port[ =]|PORT=|-p )(\d{2,5})\b/)?.[1]||
          (angular?angularPort(sources.get(prefix+'angular.json')):/\bvite\b/.test(script)?'5173':/next |react-scripts/.test(script)?'3000':'')
        add(dir,'npm run '+name,port?(/--ssl\b/.test(script)?'https':'http')+'://localhost:'+port:'','',[scripts['pre'+name],script,scripts['post'+name]].filter(Boolean).join(' → '))
      }
    }else if(file.endsWith('.csproj')){
      const settings=json(sources.get(prefix+'Properties/launchSettings.json')||'')?.profiles||{}
      const profiles=Object.entries(settings).filter(([,v])=>v?.commandName==='Project')
      if(!profiles.length&&!/Sdk\.Web|<OutputType>Exe|McpServer/i.test(text+file))continue
      const cmd='dotnet run --project '+quote(file)
      for(const [name,v] of profiles.length?profiles:[['',{}]])add(dir,cmd+(name?' --launch-profile '+quote(name):''),local(v.applicationUrl),file.slice(0,-7))
    }else if(/compose.*\.ya?ml$/i.test(file)){
      const services=text.split(/^services:\s*$/m)[1]?.split(/^\S/m)[0]||''
      for(const match of services.matchAll(/^  ([\w.-]+):\s*$/gm))add(dir,'docker compose -f '+quote(file)+' run '+match[1],'',match[1])
    }else if(/^(server|index|app)\.[cm]?js$/.test(file)&&/\.listen\(/.test(text)&&!options.some(o=>o.dir===dir&&o.cmd.startsWith('npm '))){
      const scripts=json(sources.get(prefix+'package.json')||'')?.scripts
      if(scripts?.start||scripts?.dev||scripts?.serve)continue
      const port=text.match(/\.listen\(\s*(\d{2,5})\b/)?.[1]
      add(dir,'node '+file,port?'http://localhost:'+port:'')
    }else if(file==='Makefile'){
      for(const m of text.matchAll(/^(start|dev|serve|run):/gm))add(dir,'make '+m[1])
    }else if(file.endsWith('.ps1'))add(dir,'pwsh -File '+quote(file))
    else if(file==='launch.json'||/README\.md$/i.test(file)){
      const found=text.match(/\bnpm (?:run )?(?:start|dev|serve)\b|\bdotnet run\b|https?:\/\/(?:localhost|127\.0\.0\.1):\d{1,5}\b/g)
      if(found)hints.push({path,values:[...new Set(found)].slice(0,8)})
    }
  }
  const seen=new Set(),services=[]
  for(const {detail,...item} of options){
    const key=item.dir+':'+item.cmd.split(' ')[0]+':'+item.name
    if(seen.has(key)||/^(docker|pwsh|make) /.test(item.cmd)||services.length>=16)continue
    seen.add(key)
    if(services.some(s=>s.name===item.name))item.name+=' '+(services.length+1)
    services.push(item)
  }
  const api=services.filter(s=>/api|backend/i.test(s.name)&&!/mcp/i.test(s.name))
  if(api.length===1)for(const s of services)if(s!==api[0]&&s.cmd.startsWith('npm ')&&/front|client|web|^ui$/i.test(s.name))s.depends=api[0].name
  return {options,services,hints:hints.slice(0,12),stamp:hash(fingerprints),project:projectName(root)}
}

export async function validateProfile(root,list){
  valid(Array.isArray(list)&&list.length>0&&list.length<=16)
  const names=new Set(),ports=new Set(),files=[]
  const services=[]
  for(const input of list){
    const s=blank()
    for(const k of Object.keys(s)){
      const value=input[k]??s[k]
      valid(typeof value==='string'&&value.length<=320&&!/[\x00-\x1f]/.test(value)&&!secret.test(value))
      s[k]=value.trim()
    }
    valid(/^[\p{L}\d._ -]{1,64}$/u.test(s.name)&&!names.has(s.name),'Gebruik unieke servicenamen.')
    names.add(s.name)
    const dir=resolve(root,s.dir),rel=relative(root,dir)
    valid(!isAbsolute(s.dir)&&!isAbsolute(rel)&&!rel.startsWith('..')&&!/[\\:]/.test(s.dir)&&!sensitive(s.dir)&&await realpath(dir)===dir)
    const url=localURL(s.url)
    if(url){
      const port=url.port|| (url.protocol==='https:'?'443':'80')
      valid(!ports.has(port),'Elke service heeft een eigen poort nodig.')
      ports.add(port)
    }
    valid(!s.path||url&&url.protocol!=='tcp:'&&/^\/[\w./-]*$/.test(s.path)&&!s.path.startsWith('//'))
    valid(!s.check||url&&url.protocol!=='tcp:'&&s.check.length<=100)
    for(const item of s.env.split(/\s+/).filter(Boolean)){
      const [k,v,...rest]=item.split('=')
      valid(!rest.length&&/^(?:PORT|DATABASE_NAME|ASPNETCORE_URLS|[A-Z_][A-Z_0-9]*(?:_PORT|_URL|_DATABASE|_DB_NAME|_PROJECT_NAME))$/.test(k)&&v&&
        (/^[\w.-]+$/.test(v)||localURL(v)))
    }
    const args=argumentsOf(s.cmd)
    const [tool,arg,file]=args
    valid(!s.cmd.includes('"')||args.map(quote).join(' ')===s.cmd)
    valid(!/[;&|$<>\x60%!*?]/.test(s.cmd)&&!s.cmd.includes('..')&&!s.cmd.includes('\\')&&(
      /^npm (?:run )?(?:start|serve|dev)(?: -- [\w./:= -]+)?$/.test(s.cmd)||
      /^dotnet run --project "[\w .-]+\.csproj"(?: --launch-profile "[\w .-]+")?(?: -- --urls https?:\/\/(?:localhost|127\.0\.0\.1):\d+)?$/.test(args.map((a,i)=>i===3||i===5&&args[4]==='--launch-profile'?'"'+a+'"':a).join(' '))||
      /^make (?:start|dev|serve|run)$/.test(s.cmd)||
      tool==='node'&&/^[\w./-]+\.[cm]?js$/.test(arg)&&!arg.startsWith('-')||
      tool==='pwsh'&&arg==='-File'&&/^[\w .-]+\.ps1$/i.test(file)||
      /^docker compose -f [\w.-]+\.ya?ml run [\w][\w.-]*$/.test(s.cmd)||
      s.cmd==='external'&&url),'Controleer het startcommando.')
    const entry=({node:arg,pwsh:file,dotnet:args[3],npm:'package.json',make:'Makefile',docker:args[3]})[tool]
    if(entry){
      const info=await safePath(dir,entry)
      valid(info&&info.size<=800000,'Startbestand niet gevonden of niet toegestaan.')
      files.push(hash(await readFile(info.file,'utf8')))
    }
    services.push(s)
  }
  const order=[]
  const visit=(s,chain=[])=>{
    valid(s&&!chain.includes(s.name),'Controleer de afhankelijkheden.')
    if(order.includes(s))return
    for(const dep of dependencies(s))visit(services.find(x=>x.name===dep),[...chain,s.name])
    order.push(s)
  }
  for(const s of services)visit(s)
  return {services,order,signature:hash([services,files])}
}
export const argumentsOf=cmd=>(cmd.match(/"[^"]+"|[^"\s]+/g)||[]).map(s=>s.replaceAll('"',''))
export const dependencies=s=>s.depends.split(',').map(d=>d.trim()).filter(Boolean)
