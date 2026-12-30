import {basename,extname} from 'node:path'
import {bindings} from './semantics.mjs'
import {readFile} from 'node:fs/promises'
import ts from 'typescript'
import {git,safePath,hash,testFile,sensitive} from './git.mjs'

const source=/\.(?:cs|[cm]?[jt]sx?|py|php|java|rs|go|vue|svelte|rb|kt|html|sql|cpp|h|swift|razor|cshtml)$/i
const script=/\.[cm]?[jt]sx?$/i
const skip=/^(?:if|for|foreach|while|switch|else|return|catch|constructor|function|typeof|class|select|case|const|public|private|import|from|true|false|null|undefined|readonly|var|async|await|string|number|void|new|throw|export|using|object|this|super|default|break|continue|Task|get|set|main|test)$/i
const useful=s=>s&&s.length>2&&s.length<90&&!skip.test(s)
const unique=a=>[...new Set(a.filter(Boolean))]
const stem=path=>basename(path,extname(path)).replace(/\.(component|service|spec|test|controller|module|model|routes|store)$/i,'').replace(/(Controller|Repository|Service|Validator|Dto|Tests?|Component)$/,'')||basename(path)
export const flat=doc=>doc.files.flatMap(f=>f.hunks.map(h=>({...h,path:f.path,oldPath:f.oldPath,status:f.status,omitted:f.omitted})))

function tsMembers(file,text){
  const tree=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true)
  const list=[]
  function visit(n){
    if(n.name&&(ts.isMethodDeclaration(n)||ts.isFunctionDeclaration(n)||ts.isClassDeclaration(n)||ts.isVariableDeclaration(n)||ts.isInterfaceDeclaration(n)||ts.isPropertyDeclaration(n))){
      const name=n.name.getText(tree)
      if(/^[\w$]+$/.test(name)&&useful(name)&&(!ts.isVariableDeclaration(n)||ts.isArrowFunction(n.initializer||{})||ts.isSourceFile(n.parent.parent.parent))){
        list.push({name,start:tree.getLineAndCharacterOfPosition(n.getStart()).line+1,end:tree.getLineAndCharacterOfPosition(n.end).line+1})
      }
    }
    ts.forEachChild(n,visit)
  }
  visit(tree)
  return list
}
function lineMembers(text){
  return text.split('\n').flatMap((line,i)=>{
    const m=line.match(/^\s*(?:(?:public|private|protected|internal|async|override|static|abstract|virtual|export|sealed|partial|readonly|final|suspend|pub|open|def|func|fn|class|interface|enum|struct|record|function)\s+)+(?:[\w<>,[\]?.:]+\s+)*?(\w+)\s*(?:<[^>]+>)?\s*(?:\(|\{|:|=>|$)/)
    return useful(m?.[1])?[{name:m[1],start:i+1}]:[]
  })
}
function changedRange(h){
  let n=h.newStart,first=Infinity,last=0
  for(const l of h.lines){
    if(/^[+-]/.test(l)){first=Math.min(first,n);last=n}
    if(l[0]!=='-'&&l[0]!=='\\')n++
  }
  return [Number.isFinite(first)?first:h.newStart,last]
}
function category(path){
  if(testFile(path))return 'Tests'
  if(/migration|schema\.|\.sql$/i.test(path))return 'Datamodel'
  if(/validator|validation/i.test(path))return 'Validatie'
  if(/controller|endpoint|routes?|dto\b|api[./]/i.test(path))return 'API'
  if(/\.s?css$|\.html$|\.vue$|\.tsx$|component\./i.test(path))return 'Interface'
  if(/\.json$|\.ya?ml$|\.csproj$/i.test(path))return 'Configuratie'
  return ''
}
export function flagOf(hunks){
  if(hunks.some(h=>h.omitted))return 'Afgeschermd'
  const text=hunks.map(h=>h.path+' '+h.lines.filter(l=>/^[+-]/.test(l)).join(' ')).join(' ')
  if(/migration|drop\s+(table|column)|alter table/i.test(text))return 'Datamodel'
  if(/authoriz|authenticate|permission|tenantId|[Pp]assword/i.test(text))return 'Toegang'
  if(hunks.some(h=>h.status==='D'))return 'Verwijdering'
  if(hunks.some(h=>h.lines.some(l=>/^-\s*(?:if\s*\(|throw |guard |assert|require\()/.test(l))))return 'Controle gewijzigd'
  return ''
}
export async function annotate(doc){
  for(const f of doc.files){
    let text=''
    if(!f.omitted&&source.test(f.path)&&f.status!=='D'){
      const valid=await safePath(doc.root,f.path)
      if(valid&&valid.size<1024*1024)text=await readFile(valid.file,'utf8').catch(()=>'')
    }
    let members=[]
    try{members=script.test(f.path)?tsMembers(f.path,text):lineMembers(text)}catch{members=lineMembers(text)}
    const definitions=new Map(),lines=text.split(/\r?\n/)
    for(const [i,m] of members.entries()){
      if(definitions.has(m.name)){definitions.set(m.name,null);continue}
      const end=m.end||members[i+1]?.start-1||lines.length
      definitions.set(m.name,{...m,end})
    }
    for(const h of f.hunks){
      const [a,b]=changedRange(h)
      const names=members.filter(m=>m.start>=a&&m.start<=b).map(x=>x.name)
      const container=members.findLast(m=>m.start<=a&&(!m.end||m.end>=a))
      const removed=lineMembers(h.lines.filter(l=>l[0]==='-').map(l=>l.slice(1)).join('\n'))
      const fallback=stem(f.path).split(/[.-]/).filter(useful)
      h.symbols=unique([container?.name,...names,...removed.map(x=>x.name),...fallback]).filter(useful).slice(0,8)
      h.member=container?.name||names[0]||removed[0]?.name
      // Fingerprint unambiguous declarations elsewhere in this file. Keeping
      // line numbers out of the stamp allows unrelated insertions above them.
      const tokens=new Set(h.lines.filter(l=>l[0]!== '-'&&l[0]!=='\\').join('\n').match(/[a-zA-Z_$][\w$]{2,}/g)||[])
      h.local=[]
      for(const token of tokens){
        const m=definitions.get(token)
        if(!m||m.name===h.member||m.start<=b&&m.end>=a)continue
        m.stamp??=hash(lines.slice(m.start-1,m.end).join('\n').trim())
        h.local.push({name:m.name,line:m.start,stamp:m.stamp})
        if(h.local.length>=32)break
      }
    }
  }
  return doc
}
export function buildGroups(doc,plan=[]){
  const chunks=flat(doc),groups=[],used=new Set()
  function group(parts,meta){
    if(!parts.length)return
    const paths=unique(parts.map(p=>p.path))
    const flag=flagOf(parts)
    groups.push({...meta,id:hash(parts.map(h=>h.id)),paths,flag,ids:parts.map(h=>h.id),
      add:parts.reduce((s,h)=>s+h.add,0),del:parts.reduce((s,h)=>s+h.del,0),blocked:parts.some(h=>h.omitted)})
  }
  const lookup=new Map(chunks.map(h=>[h.id,h]))
  for(const item of plan){
    const hits=unique(item.ids).map(id=>lookup.get(id)).filter(h=>h&&!h.omitted&&!used.has(h.id))
    for(const hit of hits)used.add(hit.id)
    group(hits,{title:item.title,summary:item.summary,risk:item.risk,ai:true})
  }
  const buckets=new Map()
  for(const h of chunks){
    if(used.has(h.id))continue
    const label=category(h.path)
    const key=h.omitted?h.path:label+'|'+stem(h.path).toLowerCase()+'|'+(h.member||'')
    if(!buckets.has(key))buckets.set(key,[])
    buckets.get(key).push(h)
  }
  for(const parts of buckets.values()){
    const first=parts[0],file=basename(first.path),label=category(first.path)
    const title=first.omitted?file:first.member&&first.member!==stem(first.path)?first.member:label?stem(first.path)+' · '+label:file
    const verb=({'?':'Nieuw bestand',A:'Toegevoegd',D:'Verwijderd',R:'Hernoemd',M:'Gewijzigd'})[first.status]||'Wijziging'
    const names=unique(parts.flatMap(p=>p.symbols)).slice(0,4)
    const summary=first.omitted||[verb+' · '+file,parts.length>1?parts.length+' diffblokken':null,names.length?'Symbolen: '+names.join(', '):null].filter(Boolean).join('  ·  ')
    group(parts,{title,summary,ai:false})
  }
  return groups
}

// An index of bounded, plain-text references. Never execute the repo's build, plugins or tests.
export async function references(root,hunks){
  const symbols=unique(hunks.flatMap(h=>h.symbols)).slice(0,16)
  if(!symbols.length)return {symbols,hits:[],scanned:0,total:0}
  const files=(await git(root,['ls-files','--cached','--others','--exclude-standard','-z'])).split('\0')
    .filter(p=>source.test(p)&&!sensitive(p)&&!/(?:^|\/)(?:node_modules|obj|bin|dist|vendor|coverage|build)\/|\.min\.|\.g\.cs$/i.test(p))
  files.sort((a,b)=>Number(testFile(b))-Number(testFile(a)))
  const re=new RegExp('(?<![A-Za-z0-9_$])('+symbols.map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')+')(?![A-Za-z0-9_$])','g')
  const candidates=[],seen=new Set()
  let scanned=0,bytes=0
  const windows=new Map(),ranges=new Map(),inputs=[]
  let inputBytes=0
  for(const h of hunks){
    const arr=windows.get(h.path)||[]
    arr.push([h.newStart,h.newStart+h.lines.filter(l=>l[0]!=='-').length-1])
    windows.set(h.path,arr)
    if(!ranges.has(h.path))ranges.set(h.path,[])
    ranges.get(h.path).push(changedRange(h))
  }
  files.sort((a,b)=>Number(windows.has(b))-Number(windows.has(a)))
  for(let offset=0;offset<Math.min(8000,files.length)&&bytes<65e6;offset+=32){
    const batch=await Promise.all(files.slice(offset,offset+32).map(async path=>{
      const file=await safePath(root,path).catch(()=>null)
      if(!file||file.size>550000)return
      bytes+=file.size
      return {path,text:await readFile(file.file,'utf8').catch(()=>'')}
    }))
    for(const entry of batch){
      if(!entry)continue
      scanned++
      const {path,text}=entry
      re.lastIndex=0
      if(!re.test(text)&&!windows.has(path))continue
      if(inputs.length<110&&inputBytes+text.length<2200000){
        inputs.push({path,text,ranges:ranges.get(path)})
        inputBytes+=text.length
      }
      const lines=text.split(/\r?\n/)
      for(let i=0;i<lines.length;i++){
        const line=lines[i]
        if(!line||line.length>3000||/^\s*(\/\/|\/\*|\*|import |using |# )/.test(line))continue
        if(windows.get(path)?.some(([a,b])=>i+1>=a&&i+1<=b))continue
        re.lastIndex=0
        const m=re.exec(line)
        if(!m)continue
        const key=path+'|'+m[1]
        if(seen.has(key))continue
        seen.add(key)
        const call=/^\s*\(/.test(line.slice(re.lastIndex))
        const unit=lines.slice(Math.max(0,i-24),i+1).join('\n')
        const context=lineMembers(unit).at(-1)?.name
        candidates.push({path,line:i+1,symbol:m[1],context,test:testFile(path),call,
          code:lines.slice(Math.max(0,i-2),i+3).map(l=>l.slice(0,250)),start:Math.max(1,i-1)})
        if(candidates.length>=400)break
      }
      if(candidates.length>=400)break
    }
    if(candidates.length>=400)break
  }
  const proven=await bindings(inputs)
  for(const link of proven){
    if(ranges.get(link.path)?.some(([a,b])=>link.line>=a&&link.line<=b))continue
    const file=inputs.find(f=>f.path===link.path)
    if(!file)continue
    const lines=file.text.split(/\r?\n/),i=link.line-1
    const previous=candidates.findIndex(h=>h.path===link.path&&h.symbol===link.symbol&&!h.engine)
    if(previous!==-1)candidates.splice(previous,1)
    candidates.push({...link,call:lines[i]?.includes(link.symbol+'('),test:testFile(link.path),
      code:lines.slice(Math.max(0,i-2),i+3).map(l=>l.slice(0,250)),start:Math.max(1,i-1)})
  }
  candidates.sort((a,b)=>Number(!!b.engine)-Number(!!a.engine)||Number(b.call)-Number(a.call)||symbols.indexOf(a.symbol)-symbols.indexOf(b.symbol)||a.path.localeCompare(b.path))
  const hits=[...candidates.filter(c=>!c.test).slice(0,45),...candidates.filter(c=>c.test).slice(0,20)]
  return {symbols,hits,scanned,total:files.length,truncated:hits.length<candidates.length}
}
