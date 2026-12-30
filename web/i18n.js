import {messages} from './messages.js'

export const languages=Object.freeze({nl:'Nederlands',fr:'Français',en:'English'})
const locales={nl:'nl-BE',fr:'fr-BE',en:'en-GB'}
const valid=value=>typeof value==='string'&&Object.hasOwn(languages,value)
export function readLanguage(storage){
  try{
    const code=(storage||globalThis.window?.localStorage)?.getItem('trace.language')
    if(valid(code))return code
  }catch{/* The app also works with a read-only browser profile. */}
  return 'nl'
}
export let language=readLanguage()
export const locale=()=>locales[language]
export function setLanguage(code,storage){
  if(!valid(code))return false
  language=code
  try{(storage||globalThis.window?.localStorage)?.setItem('trace.language',code)}catch{/* Keep the in-memory choice. */}
  return true
}

// Only call for labels and generated metadata. Never scan the rendered page,
// a diff, a project path, a chat transcript or a user's own notes for text.
export function tr(source,values){
  if(typeof source!=='string')return source
  let text=source
  if(language!=='nl'){
    const key=source.trim()
    if(Object.hasOwn(messages,key)){
      const translated=messages[key][language==='fr'?1:0]
      text=source===key?translated:source.replace(key,()=>translated)
    }
  }
  return values?text.replace(/\{(\w+)\}/g,(token,key)=>Object.hasOwn(values,key)?values[key]:token):text
}

export function translatedError(error){
  if(typeof error!=='string'||language==='nl')return error
  for(const start of ['De index bevat andere wijzigingen aan ','Er staat al werk in de index voor ','Latere wijzigingen in ']){
    if(error.startsWith(start)){
      const rest=error.slice(start.length)
      const end=' zouden verloren gaan. Controleer dit bestand handmatig.'
      return tr(start)+(rest.endsWith(end)?rest.slice(0,-end.length)+tr(end):rest)
    }
  }
  return tr(error)
}

export function timelineLabel(point){
  if(point.kind==='task'&&point.label!=='Afgeschermde opdracht')return point.label
  for(const prefix of ['Vóór opdracht · ','Goedgekeurd · ','Opmerking · ']){
    if(point.label.startsWith(prefix))return tr(prefix)+point.label.slice(prefix.length)
  }
  return tr(point.label)
}

export function groupTitle(group){
  if(!group||group.ai||!group.title)return group?.title
  const i=group.title.lastIndexOf(' · ')
  if(i<0)return group.title
  const suffix=group.title.slice(i+3)
  if(!['Datamodel','Validatie','Configuratie','Interface','Tests','API'].includes(suffix))return group.title
  return group.title.slice(0,i+3)+tr(suffix)
}

export function diffHeading(hunk){
  if(hunk.lines.length)return hunk.header
  for(const start of ['Hernoemd vanuit ','Bestandsmodus ']){
    if(hunk.header?.startsWith(start))return tr(start)+hunk.header.slice(start.length)
  }
  return tr(hunk.header)
}

export function languagePicker(icon){
  return `<label class="language-choice" title="${tr('Taal')} · ${languages[language]}">
    ${icon('languages')}<span>${language.toUpperCase()}</span>${icon('chevron-down')}
    <select id="language" aria-label="${tr('Taal')}">${Object.entries(languages).map(([code,title])=>
      `<option lang="${code}" value="${code}" ${code===language?'selected':''}>${title}</option>`).join('')}</select>
  </label>`
}
