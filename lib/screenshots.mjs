import {readFile} from 'node:fs/promises'
import {posix as path} from 'node:path'
import ts from 'typescript'
import {git,safePath,sensitive,testFile} from './git.mjs'

const eligible=p=>!sensitive(p)&&!testFile(p)&&!/(^|\/)(?:\.|node_modules\/|dist\/|build\/|vendor\/|coverage\/)/.test(p)
const html=p=>/\.html?$/i.test(p)&&!/\.(component|page|template)\.html?$/i.test(p)
const asset=/\.(css|png|jpe?g|gif|webp|svg|woff2?)$/i
const max=1024*1024

// Read only files known to Git or included in this review. A changed file's old
// blob is pinned to the comparison, including for a staged index or a rename.
function reader(doc,paths){
  const files=new Map(doc.files.map(f=>[f.path,f]))
  const cache=new Map()
  let budget=8*max
  async function bytes(p,before){
    if(!paths.has(p)||!eligible(p)||budget<=0)return
    const f=files.get(p)
    if(f?.omitted)return
    let data
    if(before&&f){
      if(!/^[a-f0-9]{40,64}$/.test(f.oldOid)||/^0+$/.test(f.oldOid))return
      data=await git(doc.root,['cat-file','blob',f.oldOid],{encoding:'buffer',maxBuffer:max}).catch(()=>null)
    }else{
      const meta=await safePath(doc.root,p)
      if(!meta||meta.size>max)return
      data=await readFile(meta.file).catch(()=>null)
    }
    if(!data||data.length>max||data.length>budget)return
    budget-=data.length
    return data
  }
  return (p,before=false)=>{
    const key=(before&&files.has(p)?'old:':'new:')+p
    if(!cache.has(key))cache.set(key,bytes(p,before))
    return cache.get(key)
  }
}

function references(p,source){
  const result=new Set()
  for(const match of source.matchAll(/(?:\b(?:href|src)\s*=\s*['"]|url\(\s*['"]?|@import\s+['"])([^"'?#)\s]+)/gi)){
    const ref=match[1]
    if(!asset.test(ref)||/[:\\%]|^\/\//.test(ref))continue
    const local=ref.startsWith('/')?ref.slice(1):path.join(path.dirname(p),ref)
    if(eligible(local))result.add(local)
    if(result.size===48)break
  }
  return result
}

async function snapshot(page,read,before){
  const data=await read(page,before)
  if(!data||!/<(?:!doctype html|html|body)\b/i.test(data.toString()))return
  const files={[page]:data.toString('base64')}
  const refs=references(page,data.toString())
  for(const p of refs){
    if(Object.keys(files).length>=50)break
    const content=await read(p,before)
    if(!content)continue
    files[p]=content.toString('base64')
    if(p.endsWith('.css'))for(const ref of references(p,content.toString()))refs.add(ref)
  }
  return {page,files}
}

// Parse literal Angular router declarations, never execute a project's config.
// A parameter that needs real application data is not a usable screenshot URL.
export function angularRoutes(entry,sources,targets,appRoot){
  const routes=new Set(),visited=new Set()
  function walk(file,prefix,depth){
    if(depth>12||visited.size>=180||visited.has(file+'|'+prefix)||!sources.has(file))return
    visited.add(file+'|'+prefix)
    const ast=ts.createSourceFile(file,sources.get(file),ts.ScriptTarget.Latest,true)
    function visit(node,base){
      if(routes.size>=4)return
      if(ts.isObjectLiteralExpression(node)){
        const prop=name=>node.properties.find(p=>ts.isPropertyAssignment(p)&&p.name.getText(ast)===name)?.initializer
        const part=prop('path')
        if(part){
          let segments=[]
          if(ts.isStringLiteralLike(part))segments=[part.text]
          else if(ts.isIdentifier(part)){
            // Common pattern: (['list','history'] as const).map(mode => ({path:mode,...}))
            let parent=node.parent
            while(parent&&!ts.isArrowFunction(parent))parent=parent.parent
            const call=parent?.parent
            if(parent?.parameters[0]?.name.getText(ast)===part.text&&call&&ts.isCallExpression(call)&&ts.isPropertyAccessExpression(call.expression)&&call.expression.name.text==='map'){
              let values=call.expression.expression
              while(ts.isParenthesizedExpression(values)||ts.isAsExpression(values))values=values.expression
              if(ts.isArrayLiteralExpression(values))segments=values.elements.filter(ts.isStringLiteralLike).map(v=>v.text)
            }
          }
          for(const segment of segments.slice(0,8)){
            if(!/^[\w/-]*$/.test(segment))continue
            const route=path.join(base,segment)
            for(const name of ['loadChildren','loadComponent']){
              const spec=prop(name)?.getText(ast).match(/import\(\s*['"]([^'"]+)['"]\s*\)/)?.[1]
              if(!spec)continue
              const resolved=(spec.startsWith('@app/')?path.join(appRoot,spec.slice(5)):path.join(path.dirname(file),spec))+'.ts'
              if(name==='loadChildren')walk(resolved,route,depth+1)
              else if(targets.has(resolved)&&routes.size<4)routes.add(route)
            }
            if(prop('children'))visit(prop('children'),route)
          }
          return
        }
      }
      ts.forEachChild(node,child=>visit(child,base))
    }
    visit(ast,prefix)
  }
  walk(entry,'/',0)
  return [...routes]
}

async function application(dir,paths,selected,read){
  const info=(await read(path.join(dir,'package.json')))?.toString()
  if(!info)return []
  let pkg
  try{pkg=JSON.parse(info)}catch{return []}
  const deps={...pkg.dependencies,...pkg.devDependencies}
  const angular=!!deps['@angular/core'],next=!!deps.next,vite=!!deps.vite
  if(!angular&&!next&&!vite)return []
  const script=Object.values(pkg.scripts||{}).find(s=>typeof s==='string'&&/\b(?:serve|vite|next dev)\b/.test(s)&&/--port[ =]| -p /.test(s))
  const port=Number(script?.match(/(?:--port[ =]| -p )(\d+)\b/)?.[1]||(angular?4200:next?3000:5173))
  if(port<1024||port>65535)return []
  const routes=new Set()
  const src=path.join(dir,'src/app')
  if(angular){
    const files=[...paths].filter(p=>p.startsWith(src+'/')&&/(?:^|[/.])(?:routes|router|routing|routing\.module)\.ts$/.test(p)&&eligible(p)).slice(0,180)
    const sources=new Map()
    for(const file of files){
      const data=await read(file)
      if(data)sources.set(file,data.toString())
    }
    const targets=new Set(selected.map(p=>p.replace(/\.(?:html?|s?css|less)$/,'.ts')))
    for(const file of files.filter(p=>p.endsWith('/app.routes.ts')||p.endsWith('/app-routing.module.ts'))){
      for(const route of angularRoutes(file,sources,targets,src))routes.add(route)
    }
    if(selected.some(p=>/\/(?:app\.component|styles|index)\.\w+$/.test(p)))routes.add('/')
  }else if(next){
    for(const p of selected){
      const match=path.relative(dir,p).match(/^(?:src\/)?(?:app\/(.*?\/)?page|pages\/(.+?))\.[jt]sx?$/)
      if(match)routes.add('/'+(match[1]||match[2]||'').replace(/(?:\/?index|\/)$/,''))
    }
  }else if(selected.some(p=>/^(?:index\.html|src\/(?:[Aa]pp|main|index)\.\w+)$/.test(path.relative(dir,p))))routes.add('/')
  const template=(await read(path.join(dir,angular?'src/index.html':'index.html')))?.toString()||''
  const marker=angular?template.match(/<([a-z][\w]*-[\w-]+)\b/i)?.[1]:next?'_next':'/@vite/client'
  if(!marker)return []
  return [...routes].filter(route=>/^\/[\w/-]*$/.test(route)&&!/(^|\/)(?:logout|signout|clear-site-data|delete|remove|reset)(\/|$)/i.test(route))
    .slice(0,4).map(route=>({label:route,after:{port,route,marker}}))
}

export async function screenshotPlan(doc,selected){
  if(doc.pull)return []
  const tracked=await git(doc.root,['ls-files','--cached','-z'])
  const paths=new Set([...tracked.split('\0').filter(Boolean),...doc.files.map(f=>f.path)])
  const read=reader(doc,paths)
  const pages=new Set(),apps=new Map(),styles=new Set()
  for(const p of selected.filter(eligible)){
    let dir=path.dirname(p)
    while(dir!=='.'&&!paths.has(path.join(dir,'package.json')))dir=path.dirname(dir)
    if(paths.has(path.join(dir,'package.json'))){
      if(!apps.has(dir))apps.set(dir,[])
      apps.get(dir).push(p)
    }
    if(html(p))pages.add(p)
    if(p.endsWith('.css'))styles.add(p)
  }
  const result=[]
  for(const [dir,targets] of [...apps].slice(0,4)){
    result.push(...await application(dir,paths,targets,read))
    if(result.length>=4)return result.slice(0,4)
  }
  if(styles.size){
    const candidates=[...paths].filter(p=>html(p)&&eligible(p)).sort((a,b)=>Number(!a.endsWith('index.html'))-Number(!b.endsWith('index.html')))
    for(const p of candidates.slice(0,60)){
      if(pages.size>=4)break
      const data=await read(p)
      if(data&&[...references(p,data.toString())].some(ref=>styles.has(ref)))pages.add(p)
    }
  }
  for(const page of [...pages].slice(0,4)){
    if(result.length>=4)break
    const source=(await read(page)||await read(page,true))?.toString()
    if(!source||/<(?:app-root|b-root)\b|<script\b[^>]*type=["']module["']/i.test(source))continue
    const before=await snapshot(page,read,true),after=await snapshot(page,read,false)
    if(before||after)result.push({label:page,before,after})
  }
  return result
}
