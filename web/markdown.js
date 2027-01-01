import MarkdownIt from './markdown-parser.js'
import {tr} from './i18n.js'

// Provider output is untrusted. Keep raw HTML disabled and resolve links via
// Trace actions only. Never let the WebView load a provider-supplied URL.
const md=new MarkdownIt({html:false,breaks:true,maxNesting:30})
const esc=md.utils.escapeHtml
const rules=md.renderer.rules
function link(url,files,image){
  const local=!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)
  if(local)try{url=decodeURI(url)}catch{}
  const path=url.replaceAll('\\','/').replace(/#L\d+.*$/,'')
  const file=local&&!image?files.find(f=>!f.omitted&&f.hunks?.length&&(path===f.path||path.endsWith('/'+f.path))):undefined
  const line=Number(url.match(/#L(\d+)/)?.[1])
  const hunk=file?.hunks.find(h=>line>=h.newStart&&line<h.newStart+(h.lines||[]).filter(l=>l[0]==='+'||l[0]===' ').length)||file?.hunks[0]
  const preview=image&&local
  const action=hunk?'conversationDiff:'+hunk.id:preview?'previewImage':'copyLink'
  const title=hunk||preview?url:tr('Link kopiëren')+' · '+url
  return '<button type="button" class="chat-link'+(preview?' chat-card':'')+'" data-act="'+esc(action)+'" data-url="'+esc(url)+'" title="'+esc(title)+'">'
}
rules.link_open=(tokens,i,options,env)=>link(tokens[i].attrGet('href'),env.files,false)
rules.link_close=()=>'</button>'
rules.image=(tokens,i,options,env)=>{
  const token=tokens[i],url=token.attrGet('src')
  const label=esc(token.content||url.split('/').pop())
  return token.level?label:link(url,env.files,true)+'▧ '+label+'</button>'
}
rules.text=(tokens,i)=>esc(tokens[i].content).replace(/::browser-complete\{title=&quot;([^\n]*?)&quot;\}/g,'<span class="chat-card">$1</span>')

function jsonCode(text){
  const pattern=/"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi
  let out='',pos=0
  for(const m of text.matchAll(pattern)){
    const end=m.index+m[0].length
    const type=m[0][0]!=='"'?'value':/^\s*:/.test(text.slice(end))?'key':'string'
    out+=esc(text.slice(pos,m.index))+'<span class="json-'+type+'">'+esc(m[0])+'</span>'
    pos=end
  }
  return out+esc(text.slice(pos))
}
rules.code_block=rules.fence=(tokens,i)=>{
  const {content,info}=tokens[i]
  const lang=info.trim().split(/\s/)[0].slice(0,32)||'Code'
  const code=content.replace(/\n$/,'')
  return '<div class="ai-code"><div><span>'+esc(lang)+'</span><button type="button" data-act="copyCode">'+tr('Kopiëren')+'</button></div><pre><code>'+
    (lang.toLowerCase()==='json'?jsonCode(code):esc(code))+'</code></pre></div>'
}
rules.table_open=()=>'<div class="ai-table"><table>'
rules.table_close=()=>'</table></div>'
export function chatMarkup(text,_escape,files=[]){
  if(!text)return ''
  return '<div class="ai-prose">'+md.render(String(text),{files})+'</div>'
}
