import {execFile} from 'node:child_process'
import {existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'

const dll=fileURLToPath(new URL('../tools/bin/Release/net10.0/Semantics.dll',import.meta.url))
const script=/\.[cm]?[jt]sx?$/i
export function csharp(files){
  if(!files.some(f=>f.ranges)||!existsSync(dll))return Promise.resolve([])
  return new Promise(resolve=>{
    const child=execFile('dotnet',[dll],{windowsHide:true,timeout:14000},(error,stdout)=>{
      if(error)return resolve([])
      try{resolve(JSON.parse(stdout))}catch{resolve([])}
    })
    child.stdin.on('error',()=>{})
    child.stdin.end(JSON.stringify({files}))
  })
}

function typeScript(files){
  if(!files.some(f=>f.ranges))return []
  const sources=new Map(files.map(f=>['/'+f.path,ts.createSourceFile('/'+f.path,f.text,ts.ScriptTarget.Latest,true)]))
  const options={noEmit:true,noLib:true,allowJs:true,types:[],moduleResolution:ts.ModuleResolutionKind.Bundler,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.Preserve}
  const host={
    getSourceFile:n=>sources.get(n),getDefaultLibFileName:()=>'',writeFile:()=>{},
    getCurrentDirectory:()=>'/',getCanonicalFileName:n=>n,useCaseSensitiveFileNames:()=>true,getNewLine:()=>'\n',
    fileExists:n=>sources.has(n),readFile:n=>sources.get(n)?.text
  }
  const checker=ts.createProgram([...sources.keys()],options,host).getTypeChecker()
  const changed=new Set()
  for(const f of files.filter(x=>x.ranges)){
    const tree=sources.get('/'+f.path)
    function visit(n){
      if(n.name&&(ts.isFunctionDeclaration(n)||ts.isMethodDeclaration(n)||ts.isPropertyDeclaration(n)||ts.isClassDeclaration(n)||ts.isVariableDeclaration(n))){
        const a=tree.getLineAndCharacterOfPosition(n.getStart()).line+1
        const b=ts.isClassDeclaration(n)?a:tree.getLineAndCharacterOfPosition(n.end).line+1
        if(f.ranges.some(([i,j])=>i<=b&&j>=a)){
          const sym=checker.getSymbolAtLocation(n.name)
          if(sym)changed.add(sym)
        }
      }
      ts.forEachChild(n,visit)
    }
    visit(tree)
  }
  const result=[]
  for(const tree of sources.values()){
    function visit(n){
      if(result.length>=200)return
      if(ts.isIdentifier(n)){
        let sym=checker.getSymbolAtLocation(n)
        if(sym&&(sym.flags&ts.SymbolFlags.Alias))sym=checker.getAliasedSymbol(sym)
        if(changed.has(sym)&&!sym.declarations?.some(d=>d.name===n)&&!ts.isImportSpecifier(n.parent)){
          const caller=ts.findAncestor(n,p=>ts.isMethodDeclaration(p)||ts.isFunctionDeclaration(p))
          result.push({symbol:n.text,context:caller?.name?.getText(tree),path:tree.fileName.slice(1),line:tree.getLineAndCharacterOfPosition(n.getStart()).line+1})
        }
      }
      ts.forEachChild(n,visit)
    }
    visit(tree)
  }
  return result
}

export async function bindings(files){
  const cs=csharp(files.filter(f=>/\.cs$/i.test(f.path)))
  let js=[]
  try{js=typeScript(files.filter(f=>script.test(f.path)))}catch{/* Syntax-only fallback for incomplete files. */}
  return [...js.map(x=>({...x,engine:'TypeScript'})),...(await cs).map(x=>({...x,engine:'Roslyn'}))]
}
