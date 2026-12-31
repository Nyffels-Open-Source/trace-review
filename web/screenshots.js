import {tr} from './i18n.js'

// Only inspect changed lines from the selected blocks, never neighbouring context.
export function hasVisualChanges(doc,g){
  const ids=new Set(g.ids)
  return doc.files.some(({path,hunks,omitted})=>{
    if(omitted||/(^|\/)(__tests__|tests?|specs?|e2e|docs?|fixtures|migrations|node_modules)\/|\.(test|spec|stories)\./i.test(path))return false
    const changes=hunks.filter(h=>ids.has(h.id)).flatMap(h=>h.lines||[]).filter(line=>/^[+-]\s*\S/.test(line)&&!/^.\s*(\/\/|\/\*|\* |<!--)/.test(line))
    if(!changes.length)return false
    if(/\.(html?|cshtml|razor|xaml|css|scss|sass|less|styl|svg|hbs|pug|twig|ejs|aspx|axaml|ftl|mustache|erb|blade\.php)$/i.test(path))return true
    if(!/\.(vue|svelte|astro|[cm]?[jt]sx?|dart|swift|kt|cs|php)$/i.test(path))return false
    if(/\.(cs|php)$/i.test(path)&&!/(designer|xaml|razor)\.cs$|\/(views?|forms?|pages?)\//i.test(path))return changes.some(line=>/\b(Controls\.Add|BackColor|ForeColor|new (Button|Label|TextBox))\b/.test(line))
    if(/\.(dart|swift|kt)$/i.test(path))return changes.some(line=>/\b(View|Text|Widget|Button|Column|Row|VStack|HStack)\b/.test(line))
    const component=/\.(jsx|tsx|vue|svelte|astro|component\.ts|designer\.cs)$/i.test(path)
    return changes.some(line=>{
      if(/^.\s*(import |export type |type |interface |using )/.test(line))return false
      if(component)return true
      const markup=/<\/[a-z][\w.:-]*>|<[a-z][\w.:-]*(?:\s+[^>]*|\/)?>/.test(line)
      const dom=/\b(innerHTML|outerHTML|textContent|innerText|classList|className|style|template|styles|placeholder|aria-label|createElement|setAttribute|jsx|BackColor|ForeColor)\b/.test(line)
      return markup||dom
    })
  })
}

export function shotKey(doc,g,side){
  return JSON.stringify([doc.pull?.url||doc.root,doc.pull?.base||doc.branch,doc.base,
    doc.scope?.mode||'all',doc.scope?.visualSelection||doc.scope?.token||'',g.folder===undefined?[g.title,[...g.paths].sort()]:['folder',g.folder],side])
}

export function outdated(doc,g,item){
  // Group IDs fingerprint the selected blocks, including paths and content.
  if(item.folder!==undefined)return item.folder!==g.folder||item.ids.length!==g.ids.length||item.ids.some((id,i)=>id!==g.ids[i])
  return item.id!==g.id
}

const sides=['before','after']

export function createScreenshots({icon,esc,api,status}){
  // Keep automatic images in this review's memory only. Navigating away leaves
  // an in-flight capture attached to its original revision and selection.
  const jobs=new Map()
  let current
  function requestButton(refresh){
    return '<button type="button" class="'+(refresh?'outline':'primary')+'" data-act="requestScreenshots">'+
      icon(refresh?'refresh-cw':'camera')+(refresh?tr('Screenshots vernieuwen'):tr('Screenshots aanvragen'))+'</button>'
  }
  function card(side,index,item){
    const title=side==='before'?tr('Voorheen'):tr('Nu')
    const reason=item?.error==='redirect'?tr('Aanmelding nodig voor deze pagina.'):
      item?.error?tr('De pagina is niet bereikbaar of kon niet worden weergegeven.'):tr('Geen afzonderlijke versie beschikbaar.')
    return `<section data-shot="${index}-${side}"><h3>${title}</h3>
      <div class="shot-preview">${item?.blob?'<button class="zoom" aria-label="'+esc(title+' · '+tr('Vergroten'))+'" data-act="zoom:'+index+'-'+side+'"><canvas></canvas></button>':'<p class="muted">'+reason+'</p>'}</div></section>`
  }
  function markup(){
    return '<div class="screenshots" role="status"></div>'
  }
  async function render(job){
    if(current?.job!==job||!current.button.isConnected)return
    const {button,el,doc,g}=current
    const stale=outdated(doc,g,job)
    const controls=job.loading?'':'<div class="row">'+requestButton(true)+
      (stale?'<span class="badge warn">'+icon('triangle-alert')+tr('Verouderd')+'</span>':'')+'</div>'
    const update=()=>status(button,job.loading,job.pages.some(p=>p.before?.blob||p.after?.blob),
      job.pages.some(p=>p.after?.error==='redirect'),stale)
    if(!el?.isConnected)return update()
    if(!job.pages.length){
      el.innerHTML=controls+'<div class="emptybox">'+icon(job.loading?'loader-circle':'panels-top-left')+'<b>'+
        (job.loading?tr('Screenshots maken…'):job.message?tr(job.message):tr('Geen geschikte pagina gevonden voor deze wijziging.'))+'</b></div>'
      return update()
    }
    const prompts=new Set()
    for(const page of job.pages){
      if(!stale&&page.after?.error==='redirect'&&page.plan?.port)prompts.add(page.plan.port)
    }
    const loginPrompts=[...prompts].map(port=>`<div class="shot-login">
      <div><b>${esc(tr('Meld je aan bij {site}',{site:'localhost:'+port}))}</b>
      <p>${tr('Na het inloggen maakt Trace de screenshots automatisch. Je sessie blijft binnen deze review.')}</p></div>
      <button type="button" class="primary" data-act="previewLogin:${port}" ${job.loading?'disabled':''}>${icon('log-in')}${tr('Inloggen')}</button>
      </div>`).join('')
    const progress=job.signingIn?tr('Rond de aanmelding af in het geopende venster.'):tr('Screenshots maken…')
    el.innerHTML=controls+loginPrompts+(job.loading?'<p>'+progress+'</p>':job.message?'<p>'+tr(job.message)+'</p>':'')+job.pages.map((p,i)=>
      '<h3>'+esc(p.label)+'</h3><small>'+tr(p.live?'Lokale ontwikkelserver · versie niet geverifieerd':'HTML en stijlen · zonder scripts')+'</small>'+
      (p.equal?'<p>'+tr('Er is niets visueels gewijzigd')+'</p>':'<div class="flows">'+sides.map(side=>card(side,i,p[side])).join('')+'</div>')).join('')
    update()
    for(const [i,page] of job.pages.entries())for(const side of sides){
      const canvas=el.querySelector('[data-shot="'+i+'-'+side+'"] canvas')
      if(!canvas||!page[side]?.blob)continue
      const bitmap=await createImageBitmap(page[side].blob)
      canvas.width=bitmap.width;canvas.height=bitmap.height
      canvas.getContext('2d').drawImage(bitmap,0,0)
      bitmap.close()
    }
  }
  async function capture(plan,root){
    const result=await api('capturePage',{plan,root})
    if(!result.png)return {error:result.error}
    // Node 24 and older WebView2 installations lack Uint8Array.fromBase64.
    const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(result.png):Uint8Array.from(atob(result.png),c=>c.charCodeAt(0))
    return {blob:new Blob([bytes],{type:'image/png'}),png:result.png}
  }
  async function login(port){
    const job=current?.job
    if(!job||job.loading||outdated(current.doc,current.g,job))return
    const pages=job.pages.filter(p=>p.after?.error==='redirect'&&String(p.plan?.port)===port)
    if(!pages.length)return
    job.loading=job.signingIn=true
    job.message=''
    jobs.set(job.key,job)
    void render(job)
    try{
      const result=await api('previewLogin',{plan:pages[0].plan,root:job.root})
      if(!result.signedIn){
        job.message=result.cancelled?'Aanmelding geannuleerd.':'Aanmelden is niet gelukt. Probeer opnieuw.'
        return
      }
      job.signingIn=false
      for(const page of pages){
        await render(job)
        const image=await capture(page.plan,job.root)
        delete image.png
        page.after=image
      }
    }catch{
      job.message='Aanmelden is niet gelukt. Probeer opnieuw.'
    }finally{
      job.signingIn=job.loading=false
      await render(job)
    }
  }
  async function run(job,g,onlyOpen,previousJob){
    try{
      const data=g.folder===undefined?{id:g.id}:{folder:g.folder,folderIds:g.ids,onlyOpen}
      const plans=await api('screenshotPlan',data)
      for(const plan of plans){
        const page={label:plan.label,live:!!plan.after?.port,plan:plan.after?.port?plan.after:null}
        let previous
        for(const side of sides){
          if(!plan[side])continue
          const image=await capture(plan[side],job.root)
          if(image.png){
            page.equal=image.png===previous
            previous=image.png
            delete image.png
          }
          page[side]=image
        }
        job.pages.push(page)
        if(plans.length>job.pages.length)await render(job)
      }
    }catch{
      job.message='Automatische opname mislukt.'
    }finally{
      job.loading=false
      if(!job.pages.length&&previousJob?.pages.length){
        previousJob.message=job.message||'Geen geschikte pagina gevonden voor deze wijziging.'
        jobs.set(job.key,previousJob)
        if(current?.job===job)current.job=previousJob
        return render(previousJob)
      }
      while(jobs.size>8){
        const finished=[...jobs.values()].find(j=>!j.loading)
        if(!finished)break
        jobs.delete(finished.key)
      }
      await render(job)
    }
  }
  function load(doc,g,button,onlyOpen,filter=''){
    current=null
    if(!button||g.blocked||doc.pull)return
    const el=document.querySelector('.panel .screenshots')
    const key=shotKey(doc,g,g.folder===undefined?'group':[onlyOpen,filter.trim()])
    const job=jobs.get(key)
    current={doc,g,onlyOpen,button,el,key,job}
    if(job)return void render(job)
    if(el)el.innerHTML='<div class="emptybox">'+icon('camera')+'<b>'+tr('Maak screenshots van de geselecteerde wijzigingen.')+'</b>'+requestButton(false)+'</div>'
    status(button,false,false,false,false)
  }
  function request(){
    if(!current?.el?.isConnected||!current.button.isConnected||current.job?.loading)return
    const {doc,g,onlyOpen,key,job:previous}=current
    const job={key,root:doc.root,id:g.id,folder:g.folder,ids:[...g.ids],pages:[],loading:true}
    jobs.set(key,job)
    current.job=job
    void render(job)
    return run(job,g,onlyOpen,previous)
  }
  function zoom(id){
    if(!/^\d+-(before|after)$/.test(id))return
    const card=document.querySelector('[data-shot="'+id+'"]')
    card?.classList.toggle('expanded')
    card?.scrollIntoView({block:'nearest'})
  }
  return {markup,load,request,zoom,login}
}
