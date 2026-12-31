import {spawn} from 'node:child_process'
import {resolve} from 'node:path'

const {platform,arch}=process
const portable=platform!=='win32'||process.argv.includes('--portable')
const file=platform==='darwin'?'Trace.app/Contents/MacOS/Trace':platform==='win32'?'Trace.exe':'Trace'
const binary=resolve(portable?'dist/packages/Trace-'+platform+'-'+arch:'dist',file)
const args=process.argv.slice(2).filter(arg=>arg!=='--portable')
const child=spawn(binary,args,{stdio:'inherit'})
child.on('error',error=>{console.error(error.message);process.exitCode=1})
child.on('exit',code=>{process.exitCode=code??1})
