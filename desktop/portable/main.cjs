const {app,BrowserWindow,dialog,ipcMain,protocol,session}=require('electron')
const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')
const {readFile,mkdtemp}=require('node:fs/promises')
const {join,resolve,delimiter}=require('node:path')
const {tmpdir}=require('node:os')
const {preview,closePreviews}=require('./preview.cjs')

const page='trace://app/index.html'
const smoke=process.env.TRACE_DESKTOP_SMOKE==='1'
protocol.registerSchemesAsPrivileged([{scheme:'trace',privileges:{standard:true,secure:true,supportFetchAPI:true}}])
const types={html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',woff2:'font/woff2'}

async function start(){
  if(smoke){
    const folder=await mkdtemp(join(tmpdir(),'trace-smoke-'))
    app.setPath('userData',folder)
    process.env.TRACE_DATA=join(folder,'data')
    setTimeout(()=>app.exit(1),45000).unref()
  }
  await app.whenReady()
  const runtime=join(process.resourcesPath,'runtime')
  protocol.handle('trace',async request=>{
    const file=request.url.match(/^trace:\/\/app\/([\w.-]+\.(html|css|js|svg|woff2))$/)
    if(!file||request.method!=='GET')return new Response(null,{status:403})
    const content=await readFile(join(process.resourcesPath,'ui',file[1]))
    return new Response(content,{headers:{'Content-Type':types[file[2]],'X-Content-Type-Options':'nosniff'}})
  })
  session.defaultSession.setPermissionRequestHandler((_,__,reply)=>reply(false))
  session.defaultSession.setPermissionCheckHandler(()=>false)
  const win=new BrowserWindow({width:1450,height:940,minWidth:740,minHeight:530,show:!smoke,
    webPreferences:{preload:join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,devTools:false}})
  win.setMenuBarVisibility(false)
  const contents=win.webContents
  if(smoke)contents.on('console-message',event=>console.error(event.message))
  contents.setWindowOpenHandler(()=>({action:'deny'}))
  contents.on('will-navigate',event=>event.preventDefault())
  contents.on('will-frame-navigate',event=>{
    if(![page,'trace://app/review.html'].includes(event.url))event.preventDefault()
  })
  const args=['engine.mjs']
  const folder=process.argv.slice(1).find(arg=>!arg.startsWith('-'))
  if(folder&&!smoke)args.push('--repo='+resolve(folder))
  const env={...process.env}
  if(process.platform==='darwin')env.PATH=[env.PATH,'/opt/homebrew/bin','/usr/local/bin','/usr/local/share/dotnet'].join(delimiter)
  const engine=spawn(join(runtime,process.platform==='win32'?'node.exe':'node'),args,
    {cwd:runtime,env,stdio:['pipe','pipe','ignore'],windowsHide:true})
  const running=new Set(),applying=new Set()
  let closing=false,failed=false,initializations=0
  function fail(){
    if(closing||failed)return
    failed=true
    if(!smoke)dialog.showErrorBox('Trace','The local review engine stopped. Restart Trace.')
    app.exit(1)
  }
  engine.on('error',fail)
  engine.stdin.on('error',fail)
  engine.on('exit',fail)
  const send=data=>{if(!closing)contents.send('trace:reply',data)}
  createInterface({input:engine.stdout}).on('line',line=>{
    try{
      const data=JSON.parse(line)
      running.delete(data.requestId)
      applying.delete(data.requestId)
      send(data)
      if(smoke&&data.value?.available&&++initializations===2&&contents.getURL()===page)win.close()
    }catch{fail()}
  })
  ipcMain.on('trace:request',async(event,request)=>{
    if(closing||event.sender!==contents||event.senderFrame!==contents.mainFrame||event.senderFrame.url!==page)return
    const {endpoint,requestId,data}=request||{}
    if(!Number.isSafeInteger(requestId)||requestId<1||typeof endpoint!=='string'||!data||typeof data!=='object')return
    try{
      let value
      if(endpoint==='pickFolder'){
        const result=await dialog.showOpenDialog(win,{properties:['openDirectory'],defaultPath:data.path||undefined})
        value=result.filePaths[0]||null
      }else if(endpoint==='codeFullScreen'){
        win.setFullScreen(data.enabled===true)
        value=data.enabled===true
      }else if(['capturePage','previewLogin','endPreview'].includes(endpoint)){
        value=await preview(endpoint,data,win)
      }else{
        if(['chat','plan','explain','quality','second','assessment'].includes(endpoint))running.add(requestId)
        if(['perform','gitApply','gitSync','commitApply','approve'].includes(endpoint))applying.add(requestId)
        engine.stdin.write(JSON.stringify(request)+'\n')
        return
      }
      send({requestId,value})
    }catch{send({requestId,error:'Trace could not complete the desktop action.'})}
  })
  win.on('close',event=>{
    if(applying.size){
      event.preventDefault()
      dialog.showMessageBox(win,{message:'Wait for the Git operation to finish before closing Trace.'})
      return
    }
    if(running.size&&dialog.showMessageBoxSync(win,{message:'Stop running tasks and close Trace?',buttons:['Cancel','Close'],cancelId:0})!==1){
      event.preventDefault()
      return
    }
    closing=true
    closePreviews()
    engine.stdin.end()
  })
  win.on('closed',()=>app.quit())
  contents.on('render-process-gone',fail)
  await win.loadURL(page)
}
start().catch(error=>{
  console.error(error.message)
  app.exit(1)
})
