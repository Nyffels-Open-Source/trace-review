import {tr,locale} from './i18n.js'

export function shotKey(doc,g,side){
  return JSON.stringify([doc.pull?.url||doc.root,doc.pull?.base||doc.branch,doc.base,
    doc.scope?.mode||'all',doc.scope?.token||'',g.title,[...g.paths].sort(),side])
}

export function outdated(doc,g,item){
  return item.id!==g.id||item.revision!==doc.revision
}

let connection
function database(){
  return connection??=new Promise((resolve,reject)=>{
    const req=indexedDB.open('trace-screenshots',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('images')
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
}
async function access(key,image){
  const db=await database()
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('images',image===undefined?'readonly':'readwrite')
    const store=tx.objectStore('images')
    const request=image===undefined?store.get(key):image===null?store.delete(key):store.put(image,key)
    tx.oncomplete=()=>resolve(request.result)
    tx.onabort=()=>reject(tx.error)
  })
}

async function capture(){
  const stream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false})
  const video=document.createElement('video')
  try{
    video.muted=true
    video.srcObject=stream
    await video.play()
    return await createImageBitmap(video)
  }finally{
    for(const track of stream.getTracks())track.stop()
    video.srcObject=null
  }
}

async function encode(bitmap){
  try{
    const canvas=document.createElement('canvas')
    const scale=Math.min(1,2560/Math.max(bitmap.width,bitmap.height))
    canvas.width=Math.max(1,Math.round(bitmap.width*scale))
    canvas.height=Math.max(1,Math.round(bitmap.height*scale))
    canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height)
    return await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error(tr('Afbeelding opslaan mislukt.'))),'image/png'))
  }finally{bitmap.close()}
}

export function createScreenshots({btn,icon,esc,report,status}){
  const channel=new BroadcastChannel('trace-screenshots')
  let current
  channel.onmessage=()=>current?.()
  function markup(){
    const card=(side,title)=>`<section data-shot="${side}"><h3>${title}</h3>
      <div class="shot-preview"></div><div class="shot-actions">
      ${navigator.mediaDevices?.getDisplayMedia?btn('capture:'+side,icon('camera')+tr('Scherm vastleggen'),'outline',title+' · '+tr('Scherm vastleggen')):''}
      ${btn('upload:'+side,icon('image')+tr('Afbeelding kiezen'),'smallbtn',title+' · '+tr('Afbeelding kiezen'))}
      </div></section>`
    return `<div class="screenshots"><h3>${tr('Screenshots')}</h3><p class="muted">${tr('Kies het juiste venster of een screenshot. Beelden blijven lokaal. De status volgt de code bij het toevoegen.')}</p>
      <div class="flows">${card('before',tr('Voorheen'))}${card('after',tr('Nu'))}</div></div>`
  }
  async function load(doc,g,button){
    if(!button||g.blocked){current=null;return}
    const refresh=async()=>{
      const images=await Promise.all(['before','after'].map(side=>access(shotKey(doc,g,side))))
      if(!button.isConnected||current!==run)return
      status(button,g,images.filter(Boolean))
      for(const [index,side] of ['before','after'].entries()){
        const el=document.querySelector('[data-shot="'+side+'"] .shot-preview'),item=images[index]
        if(!el)continue
        el.replaceChildren()
        if(!item)continue
        const title=index?tr('Nu'):tr('Voorheen')
        el.innerHTML='<small>'+esc(new Date(item.time).toLocaleString(locale()))+' · '+(outdated(doc,g,item)?tr('Verouderd'):tr('Actueel'))+'</small>'+
          '<button class="zoom" aria-label="'+esc(title+' · '+tr('Vergroten'))+'" data-act="zoom:'+side+'"><canvas></canvas></button>'+
          btn('removeShot:'+side,tr('Verwijderen'),'smallbtn',title+' · '+tr('Verwijderen'))
        const canvas=el.querySelector('canvas'),bitmap=await createImageBitmap(item.blob)
        canvas.width=bitmap.width;canvas.height=bitmap.height
        canvas.getContext('2d').drawImage(bitmap,0,0)
        bitmap.close()
      }
    }
    const run=()=>refresh().catch(report)
    current=run
    await run()
  }
  async function action(a,side,doc,g){
    if(!g||g.blocked||!['before','after'].includes(side))return
    const key=shotKey(doc,g,side)
    if(a==='zoom'){
      const card=document.querySelector('[data-shot="'+side+'"]')
      card?.classList.toggle('expanded')
      card?.scrollIntoView({block:'nearest'})
      return
    }
    async function save(bitmap){
      const image=bitmap?{blob:await encode(bitmap),time:Date.now(),id:g.id,revision:doc.revision}:null
      await access(key,image)
      channel.postMessage('changed')
      await current?.()
    }
    if(a==='removeShot')return save(null)
    if(a==='upload'){
      const input=document.createElement('input')
      input.type='file';input.accept='image/png,image/jpeg,image/webp'
      input.hidden=true
      document.body.append(input)
      input.oncancel=()=>input.remove()
      input.onchange=()=>{
        input.remove()
        const file=input.files[0]
        if(!file)return
        if(file.size>20000000||!['image/png','image/jpeg','image/webp'].includes(file.type))return report(Error(tr('Kies een PNG, JPEG of WebP tot 20 MB.')))
        createImageBitmap(file).then(save).catch(report)
      }
      input.click()
      return
    }
    try{await save(await capture())}
    catch(error){
      if(error.name==='NotAllowedError'||error.name==='NotSupportedError')throw Error(tr('Geen scherm vastgelegd. Kies een afbeelding als schermdeling niet beschikbaar is.'))
      throw error
    }
  }
  return {markup,load,action}
}
