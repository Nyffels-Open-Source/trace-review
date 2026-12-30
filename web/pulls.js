import {tr,translatedError} from './i18n.js'

const host=p=>p.provider==='github'?'GitHub':'Azure DevOps'
const status=p=>tr(p.status==='merged'?'Samengevoegd':p.status==='closed'?'Gesloten':p.draft?'Concept':'Open')
export function pullInfo(p,{esc,icon,btn}){
  return `<section class="pr-info">
    <strong>${esc(p.title)}</strong>
    <div>${host(p)} · #${p.number} · ${status(p)} · ${esc(p.author)}</div>
    <div class="pr-refs">${esc(p.branch)} ${icon('arrow-right')} ${esc(p.base)}</div>
    <div class="pr-version"><code>${p.head.slice(0,8)}</code> · ${tr('Alleen lokale review')}</div>
    <p>${tr('Opmerkingen en goedkeuringen blijven in Trace. Vernieuw om nieuwe commits op te halen.')}</p>
    ${p.partial?`<p>${tr('De impactanalyse kon niet alle bronbestanden inlezen.')}</p>`:''}
    <input aria-label="URL" value="${esc(p.url)}" readonly>
    <div class="row">${btn('pulls',tr('Andere PR'),'outline')}<span class="spacer"></span>${btn('refreshPull',icon('refresh-cw')+tr('PR vernieuwen'),'primary')}</div>
  </section>`
}

export function pickPull({api,doc,dialog,modal,esc,icon,iconize,open,recent}){
  let seq=0,rows=[],more=false,page=1,url=''
  const current=doc?.pull
  dialog(tr('Pull request openen'),`<section class="pr-picker">
    <label for="pr-url">${tr('Link van GitHub of Azure DevOps')}</label>
    <div class="row"><input id="pr-url" type="url" autocomplete="off" spellcheck="false" placeholder="https://github.com/…/pull/42" maxlength="2048">
      <button type="button" class="primary" id="pr-go">${tr('Openen')} ${icon('arrow-right')}</button></div>
    <div class="pr-sources" hidden><label for="pr-source">${tr('Repository')}</label><select id="pr-source"></select></div>
    <div class="row pr-find" hidden><label class="search">${icon('search')}<input type="search" id="pr-search" placeholder="${tr('Zoek op nummer, titel of auteur')}" aria-label="${tr('Open pull requests doorzoeken')}"></label></div>
    <div class="pr-results"></div>
    <div id="pr-status" role="status"></div>
    <button class="outline" type="button" id="pr-more" hidden>${tr('Meer laden')}</button>
    <div class="pr-help">${icon('shield-check')}<small>${tr('De review opent met een aparte kopie. Je werkmap blijft intact. Trace plaatst niets online.')}</small></div>
  </section>`)
  const box=modal.querySelector('.pr-picker')
  const $=q=>box.querySelector(q)
  const input=$('#pr-url'),select=$('#pr-source'),info=$('#pr-status'),results=$('.pr-results'),find=$('#pr-search')
  const valid=id=>modal.open&&box.isConnected&&id===seq
  const fail=e=>{info.textContent=translatedError(e.message);info.classList.add('pr-error')}
  function selectPull(link){
    seq++
    modal.close()
    open(link)
  }
  function draw(){
    const term=find.value.trim().toLocaleLowerCase()
    const matches=rows.filter(p=>['#'+p.number,p.title,p.author,p.branch,p.base].join(' ').toLocaleLowerCase().includes(term))
    results.innerHTML=matches.map(p=>`<button class="pr-row" type="button" data-pr="${rows.indexOf(p)}">
      ${icon(p.draft?'git-pull-request-draft':'git-pull-request')}
      <span><b>${esc(p.title)}</b><small>#${p.number} · ${esc(p.author)} · ${esc(p.branch)} → ${esc(p.base)}</small></span>
      ${p.draft?`<small>${status(p)}</small>`:''}</button>`).join('')
    info.textContent=matches.length?'':rows.length?tr('Geen resultaten.'):tr('Geen open pull requests in deze repository.')
    $('#pr-more').hidden=!more
    iconize()
  }
  async function load(link,append=false){
    const id=++seq
    info.classList.remove('pr-error')
    info.textContent=tr('Pull requests ophalen…')
    $('#pr-more').hidden=true
    if(!append){find.value='';rows=[];results.replaceChildren();more=false;$('.pr-find').hidden=true}
    try{
      const data=await api('pullList',{url:link,page:append?page+1:1})
      if(!valid(id))return
      if(data.url)return selectPull(data.url)
      if(!append){
        url=link;page=1
        if(![...select.options].some(o=>o.value===url))select.add(new Option(link,url))
        select.value=url;$('.pr-sources').hidden=false
      }else page++
      const ids=new Set(rows.map(r=>r.number))
      rows.push(...data.rows.filter(p=>!ids.has(p.number)))
      more=data.more
      $('.pr-find').hidden=!rows.length
      draw()
    }catch(e){if(valid(id)){fail(e);$('#pr-more').hidden=!append}}
  }
  const go=()=>{const v=input.value.trim();if(v)load(v);else input.focus()}
  $('#pr-go').onclick=go
  input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();go()}}
  find.oninput=draw
  select.onchange=()=>load(select.value)
  $('#pr-more').onclick=()=>load(url,true)
  results.onclick=e=>{
    const row=e.target.closest('[data-pr]')
    if(row)selectPull(rows[Number(row.dataset.pr)].url)
  }
  input.focus()
  const root=doc?.root||recent?.root
  const sources=current?Promise.resolve([{url:current.repoUrl,name:current.org+'/'+current.repo,provider:current.provider}]):root?api('pullSources',{root}):Promise.resolve([])
  sources.then(data=>{
    if(!valid(0))return
    if(!data.length){info.textContent=tr('Plak een PR-link of de link van een repository om de lijst te laden.');return}
    for(const s of data)select.add(new Option(host(s)+' · '+s.name,s.url))
    $('.pr-sources').hidden=false
    load(select.value)
  }).catch(e=>{if(valid(0))fail(e)})
}
