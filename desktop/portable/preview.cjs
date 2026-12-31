const {BrowserWindow,session}=require('electron')
const {randomUUID}=require('node:crypto')
const {setTimeout:delay}=require('node:timers/promises')
const {extname}=require('node:path')

const sessions=new Map()
const mime={html:'text/html',htm:'text/html',css:'text/css',svg:'image/svg+xml',png:'image/png',jpg:'image/jpeg',
  jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',woff:'font/woff',woff2:'font/woff2'}
const blocked={error:'unavailable'},login={error:'redirect'}
const allowed=url=>url.protocol==='https:'||url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)
const atPage=(browser,url)=>browser.webContents.getURL().replace(/\/$/,'')===url.href.replace(/\/$/,'')

async function target(plan){
  if(plan.page)return new URL('/'+plan.page.split('/').map(encodeURIComponent).join('/'),'https://snapshot.invalid')
  if(!Number.isInteger(plan.port)||plan.port<1024||plan.port>65535||!/^\/[\w/-]*$/.test(plan.route)||plan.route.includes('//')||
    typeof plan.marker!=='string'||plan.marker.length<3||plan.marker.length>100)throw Error()
  const origin='http://localhost:'+plan.port
  const response=await fetch(origin,{redirect:'manual',signal:AbortSignal.timeout(4000)})
  if([301,302,303,307,308,401,403].includes(response.status)){
    await response.body?.cancel()
    return new URL(plan.route,origin)
  }
  if(!response.ok||!response.headers.get('content-type')?.startsWith('text/html'))throw Error()
  let html=''
  for await(const chunk of response.body){
    html+=Buffer.from(chunk).toString()
    if(html.length>1024*1024)throw Error()
  }
  const marker=['_next','/@vite/client'].includes(plan.marker)?plan.marker:'<'+plan.marker
  if(!html.includes(marker))throw Error()
  return new URL(plan.route,origin)
}

function create(plan,url,interactive,parent){
  const isolated=session.fromPartition('preview-'+randomUUID(),{cache:false})
  isolated.setPermissionCheckHandler(()=>false)
  isolated.setPermissionRequestHandler((_,__,reply)=>reply(false))
  isolated.on('will-download',event=>event.preventDefault())
  const state={interactive,origins:new Set([url.origin]),redirected:false}
  if(plan.page){
    isolated.protocol.handle('https',request=>{
      const resource=new URL(request.url)
      const path=decodeURIComponent(resource.pathname.slice(1))
      const type=mime[extname(path).slice(1).toLowerCase()]
      if(resource.origin!==url.origin||!type||!Object.hasOwn(plan.files,path))return new Response(null,{status:403})
      return new Response(Buffer.from(plan.files[path],'base64'),{headers:{'Content-Type':type,
        'Content-Security-Policy':"default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; base-uri 'none'; form-action 'none'"}})
    })
  }
  isolated.webRequest.onBeforeRequest((request,done)=>{
    const dest=new URL(request.url)
    if(state.interactive&&allowed(dest)){
      state.origins.add(dest.origin)
      return done({})
    }
    const redirect=request.resourceType==='mainFrame'&&dest.origin!==url.origin
    if(redirect)state.redirected=true
    done({cancel:redirect||!state.origins.has(dest.origin)||!['GET','OPTIONS'].includes(request.method)})
  })
  const browser=state.browser=new BrowserWindow({parent,show:interactive,width:1440,height:900,useContentSize:true,
    webPreferences:{session:isolated,contextIsolation:true,nodeIntegration:false,sandbox:true,devTools:false,
      javascript:!plan.page,backgroundThrottling:false,disableDialogs:true}})
  browser.setMenuBarVisibility(false)
  const contents=browser.webContents
  contents.setAudioMuted(true)
  contents.setWindowOpenHandler(()=>({action:'deny'}))
  contents.on('page-title-updated',event=>event.preventDefault())
  contents.on('did-start-navigation',event=>{
    if(!event.isMainFrame)return
    const next=new URL(event.url)
    if(next.href!==url.href)state.left=true
    if(state.interactive)browser.setTitle('Trace · '+next.origin)
  })
  contents.on('will-navigate',event=>{
    const next=new URL(event.url)
    if(!allowed(next)||!state.interactive&&next.origin!==url.origin){
      state.redirected=true
      event.preventDefault()
    }
  })
  return state
}

async function ready(state,url){
  const {browser}=state
  if(state.redirected||!atPage(browser,url))return 'redirect'
  return browser.webContents.executeJavaScript("(()=>{const b=document.body;if(!b||document.readyState!=='complete'||b.querySelector('.startup-preloader,[aria-busy=true]'))return 'loading';if(b.querySelector('input[type=password],input[autocomplete=username],input[autocomplete=one-time-code],form[action*=login i]'))return 'redirect';return b.innerText.trim()||b.querySelector('canvas,svg,img')?'ready':'loading'})()")
}

async function run(endpoint,{plan,root,tabId},parent){
  if(endpoint==='endPreview'){closePreviews(tabId);return true}
  const signingIn=endpoint==='previewLogin'
  if(signingIn&&plan.page)return blocked
  const url=await target(plan)
  const key=JSON.stringify([tabId,root,url.origin])
  let state=sessions.get(key)
  if(state?.interactive){state.browser.focus();return login}
  if(signingIn&&state){state.browser.destroy();state=null}
  const keep=signingIn||!!state
  state??=create(plan,url,signingIn,parent)
  const {browser}=state
  if(signingIn){
    sessions.set(key,state)
    browser.on('closed',()=>sessions.delete(key))
  }
  if(state.busy)return blocked
  state.busy=true
  try{
    state.redirected=false
    if(!state.justSignedIn||!atPage(browser,url)){
      const loaded=browser.loadURL(url.href)
      const controller=new AbortController()
      try{await Promise.race([loaded,delay(20000,null,{signal:controller.signal}).then(()=>{throw Error()})])}
      finally{controller.abort()}
    }
    state.justSignedIn=false
    if(!plan.page){
      let stable=0
      for(let i=0;i<(signingIn?900:24)&&stable<3;i++){
        await delay(350)
        const status=await ready(state,url)
        if(status==='redirect'){
          if(!signingIn)return login
          state.left=true
        }
        stable=status==='ready'&&(!signingIn||state.left)?stable+1:0
      }
      if(stable<3)return login
    }
    if(signingIn){
      state.interactive=false
      state.justSignedIn=true
      browser.hide()
      return {signedIn:true}
    }
    await delay(200)
    const image=await browser.webContents.capturePage()
    if(image.isEmpty())return blocked
    if(!plan.page&&await ready(state,url)!=='ready')return login
    return {png:image.toPNG().toString('base64')}
  }catch{
    if(signingIn&&browser.isDestroyed())return {cancelled:true}
    return state.redirected?login:blocked
  }finally{
    state.busy=false
    if((!keep||signingIn&&state.interactive)&&!browser.isDestroyed())browser.destroy()
  }
}
function closePreviews(tabId){
  for(const [key,state] of sessions)if(!tabId||JSON.parse(key)[0]===tabId)state.browser.destroy()
}
module.exports={preview:(...args)=>run(...args).catch(()=>blocked),closePreviews}
