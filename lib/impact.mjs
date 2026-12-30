import {readFile} from 'node:fs/promises'
import {posix} from 'node:path'
import {git,hash,safePath,sensitive,testFile} from './git.mjs'
import {references} from './analysis.mjs'

const cache=new WeakMap()
const identifier=/\b[A-Za-z_$][\w$]{2,}\b/g
const ignored=new Set('get set new constructor require public static private string number object boolean value result data async function class this name return export import from void const interface module default main Task List Promise'.split(' '))
const route=s=>s.toLowerCase().split('?')[0].replaceAll('\\','/').replace(/^\/*|\/+$/g,'').replace(/\/(?:\{[^}]+\}|\$\{[^}]+\}|:\w+|\d+)/g,'/:id')
const codeFile=p=>/\.(?:[cm]?[jt]sx?|cs|html?|razor|vue|py|sql|java|php|go|rs|rb|json|cshtml)$/i.test(p)&&!/(^|\/)(?:vendor|obj|bin|dist|build|coverage|node_modules)\/|\.min\.|lock\.json$/i.test(p)&&!sensitive(p)
const add=(map,key,value)=>{if(!map.has(key))map.set(key,[]);map.get(key).push(value)}
const tier=path=>testFile(path)?5:/migration|\.sql$|schema|[\\/]entities[\\/]/i.test(path)?0:/validat|model|dto/i.test(path)?1:/controller|endpoint|[\\/]api[\\/]/i.test(path)?3:/component|\.html$|\.tsx$|\.vue$|\.css$/i.test(path)?4:2
export const layer=path=>['Datamodel','Model & validatie','Logica','API','Interface','Tests'][tier(path)]
export function orderGroups(groups){
  return groups.map((g,i)=>({i,rank:Math.min(...g.paths.map(tier)),flag:!!g.flag,recheck:!!g.recheck?.length}))
    .sort((a,b)=>a.rank-b.rank||b.recheck-a.recheck||b.flag-a.flag||a.i-b.i).map(x=>x.i)
}

async function indexProject(doc){
  const paths=(await git(doc.root,['ls-files','--cached','--others','--exclude-standard','-z'])).split('\0').filter(codeFile)
  const changed=new Set(doc.files.map(f=>f.path))
  paths.sort((a,b)=>Number(changed.has(b))-Number(changed.has(a)))
  const files=new Map(),defs=new Map(),routes=new Map(),tables=new Map(),into=new Map(),out=new Map()
  let bytes=0,edgeCount=0,limited=false
  for(let i=0;i<Math.min(paths.length,8000)&&bytes<65e6;i+=24){
    const batch=await Promise.all(paths.slice(i,i+24).map(async path=>{
      const file=await safePath(doc.root,path)
      if(!file||file.size>550000)return
      const text=await readFile(file.file,'utf8').catch(()=>null)
      if(!text||text.includes('\0'))return
      bytes+=file.size
      return {path,text,stamp:hash(text)}
    }))
    for(const f of batch.filter(Boolean)){
      const {path,text}=f
      files.set(path,f)
      const names=new Set()
      for(const m of text.matchAll(/(?:\b(?:class|enum|interface|record|function|struct|const|def|func|type)\s+|\b(?:internal|public|private|protected|static)\s+[\w<>.,?\[\] ]+?\s+)([a-zA-Z_$][\w$]{2,})\b/g)){
        if(!ignored.has(m[1]))names.add(m[1])
      }
      for(const name of names)add(defs,name,path)
      if(/\.sql$/i.test(path))for(const m of text.matchAll(/\b(?:CREATE|ALTER)\s+TABLE\s+(?:[\w\[\]]+\.)?[\["`]?([\w]+)/ig))add(tables,m[1].toLowerCase(),path)
      if(!path.endsWith('.cs'))continue
      const controller=posix.basename(path).replace(/Controller\.cs$/i,'')
      const prefix=(text.match(/\[Route\(\s*"([^"]+)"/i)?.[1]||'').replace(/\[controller\]/ig,controller)
      for(const m of text.matchAll(/\[Http(Get|Post|Put|Delete|Patch)(?:\(\s*"([^"]*)"\s*\))?\]/gi)){
        const key=route((m[2]?.startsWith('/')?'':prefix+'/')+(m[2]||''))
        if(key)add(routes,m[1].toLowerCase()+' '+key,path)
      }
    }
  }
  for(const {path,text} of files.values()){
    const seen=new Set()
    const link=(target,line,kind,symbol,source,confidence)=>{
      if(!target||target===path||seen.has(target))return
      if(seen.size>=90||edgeCount>=75000){limited=true;return}
      seen.add(target);edgeCount++
      const e={from:path,to:target,line,kind,symbol,source:source.trim().slice(0,200),confidence}
      add(into,target,e);add(out,path,e)
    }
    const lines=text.split(/\r?\n/)
    for(const [i,s] of lines.entries()){
      if(s.length>3000)continue
      for(const m of s.matchAll(/(?:\b(?:from|into|update|join)\s+(?:[\w\[\]]+\.)?|\b(?:ToTable|Table)\s*\(\s*["']|DbSet<\w+>\s+)[\["`]?([\w]+)/gi)){
        for(const target of tables.get(m[1].toLowerCase())||[])link(target,i+1,'Tabelnaam',m[1],s,1)
      }
      for(const match of s.matchAll(/(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*(?:\(\s*)?|templateUrl\s*:\s*)['"](\.[^'"]+)['"]/g)){
        const file=posix.normalize(posix.join(posix.dirname(path),match[1]))
        const candidates=[file,file.replace(/\.js$/,'.ts'),...['.ts','.tsx','.js','.jsx','/index.ts','/index.js'].map(x=>file+x)]
        link(candidates.find(x=>files.has(x)),i+1,'Import',match[1],s,2)
      }
      const api=s.match(/\.(get|put|post|patch|delete)(?:<.*?>)?\(\s*['"`]([^'"`]+)['"`]/i)
      if(api){
        const url=route(api[2].replace(/^\$\{[^}]+\}/,''))
        for(const [key,targets] of routes){
          const [verb,p]=key.split(' ')
          if(api[1].toLowerCase()===verb&&(url===p||url.endsWith('/'+p)))for(const t of targets)link(t,i+1,'HTTP-route',key,s,1)
        }
      }
      if(path.endsWith('.html')&&path.endsWith('.component.html')&&files.has(path.replace(/\.html$/,'.ts'))){
        link(path.replace(/\.html$/,'.ts'),i+1,'Angular-template',posix.basename(path),s,1)
      }
    }
    for(const [i,s] of lines.entries()){
      if(s.length>3000||/^\s*(?:\/\/|#|\*|import |using )/.test(s))continue
      for(const name of s.match(identifier)||[]){
        const ds=defs.get(name)
        if(ds?.length!==1)continue
        const sql=/\.sql$/i.test(path)
        link(ds[0],i+1,sql?'Databasenaam':'Symboolnaam',name,s,sql?0:1)
      }
    }
  }
  for(const entry of files.values())delete entry.text
  return {files,into,out,total:paths.length,limited:limited||files.size<paths.length}
}
export function graph(doc){
  if(!cache.has(doc))cache.set(doc,indexProject(doc).catch(error=>{cache.delete(doc);throw error}))
  return cache.get(doc)
}
export function walk(graph,starts,direction='into',depth=4,limit=90){
  const queue=[...new Set(starts)].map(path=>({path,depth:0,confidence:2,via:[]}))
  const seen=new Set(starts),rows=[]
  let limited=false
  for(let i=0;i<queue.length;i++){
    const source=queue[i]
    const edges=graph[direction].get(source.path)||[]
    for(const edge of edges){
      const path=direction==='into'?edge.from:edge.to
      if(seen.has(path))continue
      if(rows.length>=limit||source.depth>=depth){limited=true;continue}
      seen.add(path)
      const row={...edge,path,depth:source.depth+1,via:[...source.via,source.path],confidence:Math.min(source.confidence,edge.confidence),
        test:testFile(path),layer:layer(path)}
      rows.push(row);queue.push(row)
    }
  }
  return {rows,limited}
}
export async function inspectImpact(doc,hunks){
  const [direct,g]=await Promise.all([references(doc.root,hunks),graph(doc)])
  const paths=hunks.map(h=>h.path)
  const callers=walk(g,paths),dependencies=walk(g,paths,'out',3,50)
  for(const row of callers.rows){
    const proof=direct.hits.find(hit=>hit.engine&&hit.path===row.path)
    if(proof&&row.depth===1)Object.assign(row,{kind:proof.engine,confidence:2,line:proof.line,symbol:proof.symbol,source:proof.code?.[proof.line-proof.start]||row.source})
  }
  const local=hunks.flatMap(h=>(h.local||[]).map(r=>({name:r.name,path:h.path,line:r.line,member:h.member})))
  return {...direct,local,callers:callers.rows,dependencies:dependencies.rows,partial:g.limited||callers.limited||dependencies.limited,
    scannedGraph:g.files.size,totalGraph:g.total}
}
export async function dependencyReceipt(doc,path){
  const g=await graph(doc)
  const down=walk(g,[path],'out',4,90),up=walk(g,[path],'into',3,70)
  const entries=[...down.rows,...up.rows].filter(r=>r.confidence>0&&!r.test)
  return {entries:[...new Map(entries.map(r=>[r.path,g.files.get(r.path)?.stamp])).entries()],partial:g.limited||up.limited||down.limited}
}
export async function reviewChanges(doc,state){
  const live=new Map(doc.files.flatMap(f=>f.hunks.map(h=>[h.id,h])))
  const checks=Object.values(state.approved).filter(a=>live.has(a.id)&&a.receipt)
  if(!checks.length)return {}
  const g=await graph(doc),reasons={},latest=new Map()
  for(const a of checks){
    const changed=a.receipt.entries.filter(([path,stamp])=>g.files.get(path)?.stamp!==stamp).map(([path])=>path)
    if(!latest.has(a.path))latest.set(a.path,await dependencyReceipt(doc,a.path))
    const known=new Set(a.receipt.entries.map(([path])=>path))
    for(const [path] of latest.get(a.path).entries)if(!known.has(path))changed.push(path)
    if(a.receipt.local){
      const was=new Map(a.receipt.local),now=new Map(live.get(a.id).local.map(r=>[r.name,r.stamp]))
      for(const name of new Set([...was.keys(),...now.keys()]))if(was.get(name)!==now.get(name))changed.push(a.path+' · '+name)
    }
    if(changed.length)reasons[a.id]=changed
  }
  return reasons
}
