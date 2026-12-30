import {tr,locale} from './i18n.js'
import {filterSessions} from './review.js'

export function projectList(groups,query,current,expanded,{esc,icon}){
  const date=new Intl.DateTimeFormat(locale(),{day:'numeric',month:'short',year:'numeric'})
  const time=new Intl.DateTimeFormat(locale(),{dateStyle:'medium',timeStyle:'short'})
  let total=0
  const search=query.trim()
  const html=groups.map((group,i)=>{
    const rows=search?filterSessions(group.sessions,search,group.name):group.sessions
    if(!rows.length)return ''
    total+=rows.length
    const linked=rows.some(item=>item.id===current)
    const open=expanded.get(i)??(!!search||!!group.current||linked)
    const header=`<button type="button" class="project-folder" data-act="sessionFolder:${i}"
      title="${esc(group.path)}" aria-expanded="${open}" aria-controls="folder-${i}">
      ${icon(open?'chevron-down':'chevron-right')}${icon(open?'folder-open':'folder')}
      <span>${esc(group.name)}</span>${group.current?`<strong>${tr('Huidig')}</strong>`:''}
      ${!open&&linked?icon('link-2'):''}<small>${rows.length}</small></button>`
    const body=!open?'':rows.map(item=>{
      const selected=item.id===current
      const dated=Number.isFinite(item.date)
      const details=[item.label,item.branch,dated?time.format(item.date):'',item.cwd].filter(Boolean).join('\n')
      const status=item.busy?tr('Bezig'):selected?tr('Gekoppeld'):''
      return `<button type="button" class="session-row ${selected?'linked':''}" title="${esc(details)}"
        data-act="session:${esc(item.id)}" ${item.busy?'disabled':''} aria-current="${selected}">
        <span>${esc(item.label)}</span>
        ${item.branch?'<small class="session-branch">'+esc(item.branch)+'</small>':''}
        ${status?'<strong>'+status+'</strong>':'<small>'+(dated?date.format(item.date):'')+'</small>'}
      </button>`
    }).join('')
    const section=!search&&i>0&&group.folderOnly&&!groups[i-1].folderOnly?`<div class="session-divider">${tr('Overige mappen')}</div>`:''
    return `${section}<div class="session-group">${header}<div id="folder-${i}" ${open?'':'hidden'}>${body}</div></div>`
  }).join('')
  return {html,total}
}
