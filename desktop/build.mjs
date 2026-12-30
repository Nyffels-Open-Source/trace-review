import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {copyFileSync,cpSync,existsSync,mkdirSync,readFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {homedir} from 'node:os'

process.chdir(fileURLToPath(new URL('../',import.meta.url)))
if(process.platform!=='win32'||process.arch!=='x64')throw Error('Gebruik Windows x64 om de desktopapp te bouwen.')
const dotnet=(...args)=>execFileSync('dotnet',args,{stdio:'inherit'})
const out='dist'
const runtime=join(out,'runtime')
const deps=join(runtime,'node_modules')
const ui=join(out,'ui')
const licenses=join(out,'licenses')
const copy=(from,to)=>{
  mkdirSync(dirname(to),{recursive:true})
  copyFileSync(from,to)
}

dotnet('build','tools/Semantics.csproj','-c','Release','--nologo')
dotnet('publish','desktop/Trace.csproj','-c','Release','--nologo','-o',out,'-p:NuGetAudit=false')
copy(process.execPath,join(runtime,'node.exe'))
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
copy('node_modules/lucide/dist/umd/lucide.min.js',join(ui,'icons.js'))
copy('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',join(ui,'inter.woff2'))
copy('node_modules/@fontsource-variable/inter/LICENSE',join(licenses,'Inter.txt'))
copy('node_modules/lucide/LICENSE',join(licenses,'Lucide.txt'))
const sdk=readFileSync('desktop/Trace.csproj','utf8').match(/Microsoft.Web.WebView2" Version="([^"]+)"/)[1]
const nuget=process.env.NUGET_PACKAGES||join(homedir(),'.nuget','packages')
for(const name of ['LICENSE.txt','NOTICE.txt']){
  copy(join(nuget,'microsoft.web.webview2',sdk,name),join(licenses,'WebView2-'+name))
}
console.log('Klaar: dist\\Trace.exe')
