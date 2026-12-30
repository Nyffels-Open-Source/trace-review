import {spawn} from 'node:child_process'
import {homedir} from 'node:os'
import {join} from 'node:path'

const recovery='Aanmelden bij Claude Code is niet gelukt. Probeer het opnieuw of open het aanmeldvenster van Claude Code.'
const interrupted=signal=>signal.reason?.name==='TimeoutError'?'De aanmelding is verlopen. Start ze opnieuw.':'Aanmelding geannuleerd.'

// Claude owns the browser callback and its credential store. Only the process
// exit status crosses this boundary. Do not pipe login URLs or codes into Trace.
async function command(binary,action,terminal,signal,launch){
  if(signal.aborted)throw Error(interrupted(signal))
  const options={cwd:homedir(),windowsHide:true,stdio:['pipe','ignore','ignore']}
  let file=binary,args=['auth',action]
  if(terminal){
    if(process.platform!=='win32')throw Error('Het aanmeldvenster vereist Windows.')
    // Explicit fallback for installations where Claude asks for a manual code.
    // Start-Process creates a separate interactive console and waits for it.
    file=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
    // Stop only this login process, never its browser or unrelated sessions.
    args=['-NoProfile','-NonInteractive','-Command',[
      "$ErrorActionPreference='Stop'",
      "$p=Start-Process -FilePath $env:TRACE_CLAUDE -ArgumentList @('auth','login') -WindowStyle Normal -PassThru",
      '$cancel=[System.IO.StreamReader]::new([Console]::OpenStandardInput()).ReadLineAsync()',
      'while(-not $p.WaitForExit(200)){if($cancel.IsCompleted){if(-not $p.HasExited){$p.Kill()}; exit 1}}',
      'exit $p.ExitCode'
    ].join('; ')]
    options.env={...process.env,TRACE_CLAUDE:binary}
  }
  return new Promise((resolve,reject)=>{
    let child
    try{child=launch(file,args,options)}catch{return reject(Error(recovery))}
    child.stdin?.on('error',()=>{})
    function cancel(){
      if(child.exitCode!==null)return
      if(terminal)child.stdin.end('cancel\n')
      else child.kill()
    }
    const finish=code=>{
      signal.removeEventListener('abort',cancel)
      if(signal.aborted)reject(Error(interrupted(signal)))
      else if(code===0)resolve()
      else reject(Error(action==='status'?'Claude Code kon de nieuwe aanmelding niet bevestigen. Probeer het opnieuw.':recovery))
    }
    child.once('error',()=>finish(null))
    child.once('close',finish)
    signal.addEventListener('abort',cancel,{once:true})
    if(signal.aborted)cancel()
  })
}

export async function signInClaude(binary,signal,terminal=false,launch=spawn){
  if(!binary)throw Error('Claude Code is niet geïnstalleerd. Installeer de CLI en herstart Trace.')
  await command(binary,'login',terminal,signal,launch)
  await command(binary,'status',false,signal,launch)
}
