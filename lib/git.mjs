import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createHash} from 'node:crypto'
import {basename,resolve,relative,isAbsolute,sep} from 'node:path'
import {lstat,realpath,readFile} from 'node:fs/promises'
import {structuredPatch} from 'diff'

const exec=promisify(execFile)
export const staleReview=message=>Object.assign(Error(message),{code:'STALE_REVIEW'})
export const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,32)
export const sensitive=name=>/(?:^|\/)(?:\.env(?:\..*)?|[^/]*\.env|\.npmrc|\.pypirc|\.netrc|id_(?:rsa|dsa|ed25519)|credentials(?:\..*)?|secrets?(?:\..*)?|[^/]+\.(?:pem|pfx|p12|key|kdbx|jks))(?:\/|$)/i.test(name)
export const testFile=name=>/(?:^|[/.\\_-])(?:tests?|specs?|__tests__)(?:[/.\\_-]|$)/i.test(name)||/(?:Test|Tests|Spec)\.\w+$/.test(name)
export async function git(cwd,args,options={}){
  try{
    const {stdout}=await exec('git',['--no-optional-locks','--no-pager','--literal-pathspecs','-c','core.fsmonitor=false','-c','color.ui=false',...args],{
      cwd,maxBuffer:40*1024*1024,timeout:40000,windowsHide:true,env:{...process.env,GIT_TERMINAL_PROMPT:'0',GIT_NO_LAZY_FETCH:'1'},...options
    })
    return stdout
  }catch(e){
    if(e.code==='ENOENT')throw Error('Git of de gekozen map is niet gevonden.')
    if(/not a git repository/i.test(e.stderr))throw Error('Deze map hoort niet bij een Git-repository.')
    throw Error((e.stderr?.toString().trim()||e.message).slice(0,400))
  }
}

export async function inspect(dir){
  if(typeof dir!=='string'||!isAbsolute(dir)||/^[/\\]{2}/.test(dir))throw Error('Kies een absolute lokale projectmap.')
  const root=await realpath((await git(dir,['rev-parse','--show-toplevel'])).trimEnd())
  const [head,branch,branches]=await Promise.all([
    git(root,['rev-parse','--verify','HEAD']).catch(()=>''),
    git(root,['symbolic-ref','-q','--short','HEAD']).catch(()=>''),
    git(root,['for-each-ref','--format=%(refname:short)','refs/heads','refs/remotes','refs/tags'])
  ])
  return {root,name:basename(root),head:head.trim(),branch:branch.trim()||'HEAD '+head.slice(0,8),
    refs:branches.trim().split(/\r?\n/).filter(v=>v&&!v.startsWith('-'))}
}

export async function safePath(root,path){
  const file=resolve(root,path)
  const rel=relative(root,file)
  if(!rel||rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel)||sensitive(path))return
  const st=await lstat(file).catch(()=>null)
  if(!st?.isFile()||await realpath(file).catch(()=>null)!==file)return
  return {file,size:st.size}
}

export function rawList(data){
  const chunks=data.split('\0'), files=[]
  for(let i=0;chunks[i];){
    const [oldMode,mode,oldOid,newOid,flag]=chunks[i++].slice(1).split(' ')
    const old=chunks[i++],path=flag.startsWith('R')?chunks[i++]:old
    files.push({path,oldPath:path!==old?old:undefined,status:flag[0],mode,oldMode,oldOid,newOid})
  }
  return files
}
const linesOf=t=>t.replace(/\r\n/g,'\n').split('\n')
export function parseHunks(patch){
  const hunks=[]
  for(const line of linesOf(patch)){
    const header=line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
    if(header)hunks.push({oldStart:+header[1],newStart:+header[2],header:line,lines:[]})
    else if(hunks.length&&line)hunks.at(-1).lines.push(line)
  }
  return hunks
}
function finish(file,hunks){
  let additions=0,deletions=0
  const seen=new Map()
  file.hunks=hunks.map(h=>{
    const fingerprint=['A','?'].includes(file.status)
      ?hash([file.path,'added',h.lines])
      :hash([file.path,file.oldPath,file.mode,file.oldMode,h.header.replace(/^@@ .*? @@/,''),h.lines])
    const n=seen.get(fingerprint)||0
    seen.set(fingerprint,n+1)
    const add=h.lines.filter(l=>l[0]==='+').length,del=h.lines.filter(l=>l[0]==='-').length
    additions+=add;deletions+=del
    return {...h,id:fingerprint+'-'+n,add,del}
  })
  file.additions=additions;file.deletions=deletions
  return file
}

export const diffOpts=['diff','--no-color','--no-ext-diff','--no-textconv','--no-relative','--ignore-submodules=none','--find-renames','--no-abbrev','--no-indent-heuristic','--diff-algorithm=myers','--no-compact-summary','--src-prefix=a/','--dst-prefix=b/']
const maxFile=1024*1024, maxDiff=8*maxFile

// Use the original blob from the reviewed diff, even if the index or worktree
// has since changed. No paths or Git expressions are supplied by the UI.
export async function baseLines(doc,hunkId){
  const file=doc.files.find(f=>f.hunks.some(h=>h.id===hunkId))
  if(!file||file.omitted||sensitive(file.path)||sensitive(file.oldPath||''))throw Error('Bestand niet beschikbaar voor deze review.')
  if(['?','A'].includes(file.status))return []
  const oid=file.oldOid
  if(!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid)||/^0+$/.test(oid))throw Error('Geen leesbare Git-basis. Vernieuw de review.')
  const size=Number(await git(doc.root,['cat-file','-s',oid]))
  if(!Number.isSafeInteger(size)||size>maxFile)throw Error('Het basisbestand is groter dan 1 MiB.')
  const data=await git(doc.root,['cat-file','blob',oid],{encoding:'buffer',maxBuffer:maxFile+1})
  const text=data.toString('utf8')
  if(data.includes(0)||text.includes('\uFFFD'))throw Error('Het basisbestand is binair of bevat geen geldige UTF-8.')
  const lines=linesOf(text)
  if(lines.at(-1)==='')lines.pop()
  return lines
}

export async function collect(dir,base='HEAD',pull){
  const info=await inspect(dir)
  if(pull){
    if(info.head!==pull.head||base!==pull.base)throw staleReview('De PR-versie is gewijzigd. Vernieuw de review.')
    Object.assign(info,{branch:pull.branch,name:pull.repo+' #'+pull.number,pull,refs:[]})
  }else if(await lstat(resolve(info.root,'.git','trace-pull.json')).catch(()=>null)){
    throw Error('Open deze versie via de pull request.')
  }
  const {root,head,refs}=info
  if(!pull&&(!['HEAD',':index',...refs].includes(base)||!base||base.startsWith('-')))throw Error('De gekozen basis bestaat niet meer. Kies opnieuw een branch.')
  const baseSha=pull?pull.anchor:base===':index'?'':base==='HEAD'?head:(await git(root,['merge-base','HEAD',base])).trim()
  // An unborn repository can compare against the empty tree without writing it.
  const from=pull?[baseSha,head]:base===':index'?[]:[baseSha||createHash((await git(root,['rev-parse','--show-object-format'])).trim()).update('tree 0\0').digest('hex')]
  const [raw,others,conflicts]=await Promise.all([
    git(root,[...diffOpts,'--raw','-z',...from,'--']),
    pull?'':git(root,['ls-files','--others','--exclude-standard','-z']),
    pull?'':git(root,['ls-files','--unmerged','-z'])
  ])
  const unmerged=new Set(conflicts.split('\0').map(x=>x.slice(x.indexOf('\t')+1)))
  const all=rawList(raw)
  for(const path of others.split('\0'))if(path)all.push({path,status:'?'})
  const files=[],batches=[]
  let total=0,batch=[],chars=0,bytes=0
  const flush=()=>{if(batch.length)batches.push(batch);batch=[];chars=bytes=0}
  for(const f of all){
    if(files.length>=4000)throw Error('Meer dan 4000 bestanden. Verklein de vergelijking of werk je .gitignore bij.')
    files.push(f)
    if(sensitive(f.path)||sensitive(f.oldPath||''))f.omitted='Gevoelig bestand · inhoud afgeschermd'
    else if(unmerged.has(f.path))f.omitted='Onopgelost mergeconflict'
    else if([f.mode,f.oldMode].some(v=>['120000','160000'].includes(v)))f.omitted='Symlink of submodule'
    else if(total>=maxDiff)f.omitted='Vergelijkingslimiet bereikt'
    else{
      const meta=f.status==='D'?{size:0}:await safePath(root,f.path)||
        (pull&&/^[0-9a-f]{40}$/.test(f.newOid)?{size:Number(await git(root,['cat-file','-s',f.newOid]))}:undefined)
      if(!meta)f.omitted='Bestand niet veilig leesbaar'
      else if(meta.size>maxFile)f.omitted='Bestand groter dan 1 MiB'
      else if(f.status==='?'){
        const data=await readFile(meta.file)
        if(data.includes(0)||data.toString('utf8').includes('\uFFFD'))f.omitted='Binair of geen UTF-8'
        else{
          const text=data.toString('utf8').replace(/\r\n/g,'\n')
          const hunks=structuredPatch('',f.path,'',text).hunks.map(h=>({...h,header:`@@ -0,0 +1,${h.newLines} @@`}))
          total+=data.length
          finish(f,hunks)
        }
      }else{
        chars+=f.path.length+(f.oldPath?.length||0)+8;bytes+=meta.size
        batch.push(f)
        if(chars>10000||bytes>4*maxFile||batch.length>=150)flush()
      }
    }
  }
  flush()
  async function patches(group){
    if(total>=maxDiff){for(const f of group)f.omitted='Vergelijkingslimiet bereikt';return}
    const paths=[...new Set(group.flatMap(f=>f.oldPath?[f.oldPath,f.path]:[f.path]))]
    let output
    try{output=await git(root,[...diffOpts,'--raw','-z','--patch','--unified=3',...from,'--',...paths])}
    catch(e){
      if(!e.message.includes('maxBuffer'))throw e
      if(group.length===1){group[0].omitted='Diff te groot';return}
      const split=Math.ceil(group.length/2)
      await patches(group.slice(0,split));await patches(group.slice(split));return
    }
    const cut=output.indexOf('\0\0')
    const names=rawList(output.slice(0,cut))
    const patches=output.slice(cut+2).split(/^diff --git /m).slice(1)
    if(cut<0||names.length!==patches.length)throw staleReview('De werkmap wijzigde tijdens het vergelijken. Vernieuw de review.')
    for(const f of group){
      const index=names.findIndex(n=>n.path===f.path&&n.oldPath===f.oldPath&&n.status===f.status)
      if(index===-1)throw staleReview('De werkmap of hernoeming is veranderd. Vernieuw de review.')
      const patch=patches[index]
      if(/^Binary files /m.test(patch)||patch.includes('\uFFFD'))f.omitted='Binair of geen UTF-8'
      else if(patch.length>maxFile||total+patch.length>maxDiff)f.omitted='Diff te groot'
      else{total+=patch.length;finish(f,parseHunks(patch))}
    }
  }
  for(const group of batches)await patches(group)
  for(const f of files){
    if(!f.hunks?.length){
      const header=f.omitted||(f.oldPath?'Hernoemd vanuit '+f.oldPath:f.status==='D'?'Leeg bestand verwijderd':f.status==='?'||f.status==='A'?'Leeg bestand toegevoegd':`Bestandsmodus ${f.oldMode} → ${f.mode}`)
      finish(f,[{header,lines:[],oldStart:0,newStart:0}])
    }
  }
  const anchor=base===':index'?hash(await git(root,['ls-files','--stage','-z'])):baseSha
  const revision=hash([info.branch,head,base,anchor,files.map(f=>[f.status,f.oldOid,f.hunks.map(h=>[h.id,h.newStart])])])
  return {...info,base,baseSha,anchor,files,revision}
}
