import {tr} from './i18n.js'

export function panelSizes(shell){
  let key='',saved={}
  const panes=[]
  function layout(){
    const width=shell.clientWidth
    if(!width||width<=1180||document.body.classList.contains('code-expanded'))return
    const chat=!document.body.classList.contains('hide-chat')
    const values=panes.map(({id,min,max,ratio})=>Math.max(min,Math.min(max,saved[id]||Math.round(width*ratio))))
    let excess=values[0]+(chat?values[1]:0)+600-width
    if(excess>0&&chat){
      const cut=Math.min(excess,values[1]-panes[1].min)
      values[1]-=cut
      excess-=cut
    }
    if(excess>0)values[0]=Math.max(panes[0].min,values[0]-excess)
    panes.forEach(({id,handle},i)=>{
      shell.style.setProperty('--'+id+'-width',values[i]+'px')
      handle.setAttribute('aria-valuenow',values[i])
      handle.setAttribute('aria-label',i?tr('Breedte van chat'):tr('Breedte van wijzigingen'))
    })
  }
  function save(){
    try{localStorage.setItem(key,JSON.stringify(saved))}catch{}
  }
  function pane(id,min,max,ratio,direction){
    const handle=document.createElement('div')
    handle.className='pane-resizer resize-'+id
    handle.tabIndex=0
    handle.setAttribute('role','separator')
    handle.setAttribute('aria-controls',id)
    handle.setAttribute('aria-orientation','vertical')
    handle.setAttribute('aria-valuemin',min)
    handle.setAttribute('aria-valuemax',max)
    shell.append(handle)
    panes.push({id,min,max,ratio,handle})
    const update=x=>{
      saved[id]=Math.min(max,Math.max(min,x))
      layout()
    }
    const value=()=>Number(handle.getAttribute('aria-valuenow'))
    handle.onpointerdown=e=>{
      if(e.button!==0)return
      const x=e.clientX,size=value()
      handle.setPointerCapture(e.pointerId)
      handle.onpointermove=event=>update(size+direction*(event.clientX-x))
    }
    handle.onlostpointercapture=()=>{handle.onpointermove=null;save()}
    handle.ondblclick=()=>{delete saved[id];layout();save()}
    handle.onkeydown=e=>{
      if(e.key==='Home')handle.ondblclick()
      else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
        update(value()+(e.key==='ArrowRight'?1:-1)*direction*16)
        save()
      }else return
      e.stopPropagation()
      e.preventDefault()
    }
  }
  pane('queue',245,520,.205,1)
  pane('chat',292,650,.225,-1)
  new ResizeObserver(layout).observe(shell)
  new MutationObserver(layout).observe(document.documentElement,{attributes:true,attributeFilter:['lang']})
  new MutationObserver(layout).observe(document.body,{attributes:true,attributeFilter:['class']})
  return {open(root){
    key='trace.widths.v1:'+root
    try{saved=JSON.parse(localStorage.getItem(key))||{}}catch{saved={}}
    if(typeof saved!=='object'||Array.isArray(saved))saved={}
    for(const id of ['queue','chat'])if(!Number.isFinite(saved[id]))delete saved[id]
    layout()
  }}
}
