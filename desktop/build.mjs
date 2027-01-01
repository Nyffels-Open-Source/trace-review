import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {chmodSync,writeFileSync,copyFileSync,cpSync,existsSync,mkdirSync,readFileSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {homedir} from 'node:os'

process.chdir(fileURLToPath(new URL('../',import.meta.url)))
const windows=process.platform==='win32'
const portable=!windows||process.argv.includes('--portable')
if(!['win32','darwin','linux'].includes(process.platform)||!['x64','arm64'].includes(process.arch)||windows&&process.arch!=='x64')
  throw Error('Unsupported desktop target: '+process.platform+'-'+process.arch)
const dotnet=(...args)=>execFileSync('dotnet',args,{stdio:'inherit'})
const out=portable?'dist/portable':'dist'
const runtime=join(out,'runtime')
const deps=join(runtime,'node_modules')
const ui=join(out,'ui')
const licenses=join(out,'licenses')
const copy=(from,to)=>{
  mkdirSync(dirname(to),{recursive:true})
  copyFileSync(from,to)
}

if(windows)dotnet('publish','runner/TraceRunner.csproj','-c','Release','--nologo','-o',join(runtime,'runner'),'-p:NuGetAudit=false')
dotnet('build','tools/Semantics.csproj','-c','Release','--nologo')
if(!portable)dotnet('publish','desktop/Trace.csproj','-c','Release','--nologo','-o',out,'-p:NuGetAudit=false')
const node=join(runtime,windows?'node.exe':'node')
copy(process.execPath,node)
if(!windows)chmodSync(node,0o755)
copy('LICENSE',join(licenses,'Trace.txt'))
const nodeLicense=join(dirname(process.execPath),'LICENSE')
if(existsSync(nodeLicense))copy(nodeLicense,join(licenses,'Node.txt'))
copy('engine.mjs',join(runtime,'engine.mjs'))
cpSync('lib',join(runtime,'lib'),{recursive:true})
cpSync('node_modules/diff',join(deps,'diff'),{recursive:true})
for(const file of ['package.json','lib/typescript.js','LICENSE.txt','ThirdPartyNoticeText.txt']){
  copy(join('node_modules/typescript',file),join(deps,'typescript',file))
}
const helper='tools/bin/Release/net10.0'
for(const file of ['Microsoft.CodeAnalysis.CSharp.dll','Microsoft.CodeAnalysis.dll','Semantics.dll','Semantics.deps.json','Semantics.runtimeconfig.json']){
  copy(join(helper,file),join(runtime,helper,file))
}
cpSync('web',ui,{recursive:true})
copy('node_modules/markdown-it/dist/browser/markdown-it.esm.min.mjs',join(ui,'markdown-parser.js'))
copy('node_modules/markdown-it/LICENSE',join(licenses,'Markdown-it.txt'))
copy('node_modules/lucide/dist/umd/lucide.min.js',join(ui,'icons.js'))
copy('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',join(ui,'inter.woff2'))
copy('node_modules/@fontsource-variable/inter/LICENSE',join(licenses,'Inter.txt'))
copy('node_modules/lucide/LICENSE',join(licenses,'Lucide.txt'))
if(portable){
  const {packager}=await import('@electron/packager')
  const {version,license}=JSON.parse(readFileSync('package.json','utf8'))
  const dir=join(out,'app')
  for(const name of ['main.cjs','preload.cjs','preview.cjs'])copy(join('desktop/portable',name),join(dir,name))
  writeFileSync(join(dir,'package.json'),JSON.stringify({name:'trace-review',productName:'Trace',version,license,main:'main.cjs'}))
  const [folder]=await packager({
    dir:resolve(dir),out:resolve('dist/packages'),name:'Trace',appBundleId:'be.nyffels.trace-review',
    platform:process.platform,arch:process.arch,electronVersion:'45.8.3',
    asar:true,prune:false,overwrite:true,extraResource:[runtime,ui,licenses].map(p=>resolve(p))
  })
  if(process.platform==='darwin')execFileSync('codesign',['--force','--deep','--sign','-',join(folder,'Trace.app')],{stdio:'inherit'})
  console.log('Klaar: '+folder)
}else{
  const sdk=readFileSync('desktop/Trace.csproj','utf8').match(/Microsoft.Web.WebView2" Version="([^"]+)"/)[1]
  const nuget=process.env.NUGET_PACKAGES||join(homedir(),'.nuget','packages')
  for(const name of ['LICENSE.txt','NOTICE.txt']){
    copy(join(nuget,'microsoft.web.webview2',sdk,name),join(licenses,'WebView2-'+name))
  }
  console.log('Klaar: dist\\Trace.exe')
}
