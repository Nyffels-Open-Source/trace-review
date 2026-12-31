const {contextBridge,ipcRenderer}=require('electron')

if(process.isMainFrame&&location.href==='trace://app/index.html'){
  contextBridge.exposeInMainWorld('traceDesktop',{
    postMessage:request=>ipcRenderer.send('trace:request',request),
    addEventListener(type,receive){
      if(type==='message')ipcRenderer.on('trace:reply',(_,data)=>receive({data}))
    }
  })
}
