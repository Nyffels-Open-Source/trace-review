import {tr} from './i18n.js'
export function createClaudeLogin({el,api,btn,icon,esc,iconize,setBusy,success}){
  let pending=false,stop='',terminal=false
  const heading=()=>'<div class="row"><div class="agent-logo claude">'+icon('asterisk')+`</div><h2 id="login-title">${tr('Inloggen bij Claude Code')}</h2></div>`
  const alternate=()=>btn('loginWindow',icon('square-terminal')+tr('Aanmeldvenster openen'),'smallbtn')
  function show(error=''){
    const text=terminal?tr('Volg de stappen in het aanmeldvenster van Claude Code. Voer een eventuele bevestigingscode alleen daar in.'):
      tr('Meld je aan in je browser en geef Claude Code toegang. Zodra Claude Code de aanmelding bevestigt, kun je hier verder.')
    el.innerHTML=heading()+`<p>${esc(error||text)}</p>
      ${error?'':'<div class="running" role="status">'+icon('loader-circle')+`${tr('Wachten op Claude Code…')}</div>`}
      ${terminal&&!error?'':`<div class="login-fallback"><small>${tr('Geen browser geopend of vraagt Claude om een code?')}</small>`+alternate()+'</div>'}
      <div class="row"><span class="spacer"></span>${btn('loginCancel',error?tr('Sluiten'):tr('Annuleren'),'outline')}
        ${error?btn('claudeLogin',tr('Opnieuw inloggen'),'primary'):''}</div>`
    iconize()
    if(!el.open)el.showModal()
    el.querySelector('[data-act="loginCancel"]').focus()
  }
  function finish(ok){
    el.close()
    setBusy(false)
    if(ok)success()
  }
  async function begin(useWindow=false){
    if(pending)return
    pending=true;stop='';terminal=useWindow
    setBusy(true)
    show()
    let error
    try{
      const answer=await api('claudeLogin',{provider:'claude',confirmed:true,terminal})
      if(!answer?.signedIn)throw Error(tr('Claude Code heeft de aanmelding niet bevestigd.'))
    }catch(e){error=e.message||tr('Inloggen is niet gelukt.')}
    pending=false
    if(!error)return finish(true)
    if(stop==='window')return begin(true)
    if(stop==='cancel')return finish(false)
    show(error)
  }
  async function cancel(action){
    if(stop&&pending)return
    if(!pending)return action==='window'?begin(true):finish(false)
    stop=action
    for(const button of el.querySelectorAll('button'))button.disabled=true
    el.querySelector('.running').textContent=tr('Aanmelding stoppen…')
    try{await api('cancelClaudeLogin',{provider:'claude'})}
    catch{
      if(!pending)return
      stop=''
      show()
    }
  }
  el.addEventListener('cancel',e=>{e.preventDefault();cancel('cancel')})
  return {begin,cancel,get open(){return el.open}}
}
