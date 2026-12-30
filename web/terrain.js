// Contour lines of a fixed height field. Coordinates stay in the same print frame
// at every DPI. The three routes echo the junction in the application mark.
export function terrain(){
  const w=640,h=980,step=5,cols=w/step+1
  const samples=[]
  for(let y=0;y<=h;y+=step){
    for(let x=0;x<=w;x+=step){
      const a=x+23*Math.sin(y/83)+8*Math.sin(y/50+x/47)
      const b=y+24*Math.sin(x/110)+6*Math.sin(x/32-y/60)
      const hill=(u,v,r,t)=>Math.exp(-(((a-u)/r)**2+((b-v)/t)**2))
      samples.push(8*hill(40,720,240,290)+5*hill(530,250,180,185)+
        2*hill(340,480,105,165)-3*hill(330,720,130,130)+4*hill(610,945,235,190)+
        2*hill(-20,230,200,215)+.25*Math.sin((a+b)/52)+.08*Math.sin(a/19-b/30))
    }
  }
  const lines=['','']
  for(let y=0;y<h;y+=step)for(let x=0;x<w;x+=step){
    const i=y/step*cols+x/step
    const values=[samples[i],samples[i+1],samples[i+cols+1],samples[i+cols]]
    const vertices=[[x,y],[x+step,y],[x+step,y+step],[x,y+step]]
    for(let level=Math.ceil(Math.min(...values)*6);level<=Math.max(...values)*6;level++){
      const segment=[]
      for(let j=0;j<4;j++){
        const k=(j+1)%4,v=level/6
        if((values[j]>v)===(values[k]>v))continue
        const t=(v-values[j])/(values[k]-values[j])
        segment.push(vertices[j].map((p,n)=>(p+(vertices[k][n]-p)*t).toFixed(1)).join(' '))
      }
      while(segment.length>=2)lines[Number(level%5===0)]+='M'+segment.shift()+'L'+segment.shift()
    }
  }
  const stations=[[80,772],[209,608],[359,451],[359,290],[483,146],[540,413],[458,634],[551,752]]
  return `<svg class="terrain" viewBox="0 0 640 980" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <pattern id="grid" width="100" height="100" patternUnits="userSpaceOnUse"><path d="M0 50h100M50 0v100" stroke="#c1ebd9" opacity=".09"/><path d="M45 50h10M50 45v10" stroke="#c1ebd9" opacity=".54"/></pattern>
      <linearGradient id="fade" x2="0" y2="1"><stop stop-color="#10342f"/><stop offset=".36" stop-color="#10342f" stop-opacity="0"/><stop offset=".8" stop-color="#10342f" stop-opacity="0"/><stop offset="1" stop-color="#10342f" stop-opacity=".48"/></linearGradient>
    </defs>
    <rect width="640" height="980" fill="#10342f"/>
    <g fill="none" stroke-linecap="round" stroke="#579e84"><path d="${lines[0]}" opacity=".47" stroke-width=".92"/><path d="${lines[1]}" stroke-width="1.25" opacity=".8"/></g>
    <rect width="640" height="980" fill="url(#grid)"/>
    <g fill="none" stroke-linejoin="round" stroke-linecap="round">
      <path d="M-50 895L80 772V752Q80 732 99 713L190 622Q209 603 209 580V550Q209 532 230 511L270 471Q290 451 312 451H359V290L483 146V-20" stroke="#0d312b" stroke-width="13"/>
      <path d="M209 608H410Q430 608 458 634L530 706Q551 727 551 752V840Q551 860 576 885L675 984" stroke="#83cbb0" stroke-width="4"/>
      <path d="M359 451H478Q502 451 519 434L540 413L665 288" stroke="#f1eedb" stroke-width="5"/>
      <path d="M-50 902L80 772V748Q80 735 99 716L209 608V550Q209 532 230 511L270 471Q290 451 312 451H359V290L483 146V-20" stroke="#ff976b" stroke-width="5"/>
      <path d="M359 451L225 317Q203 295 173 295H84" stroke="#f1eedb" stroke-dasharray="4 9" stroke-width="2.5"/>
    </g>
    <g stroke="#10342f" stroke-width="4" fill="#f3f5e8">${stations.map(([x,y])=>`<circle cx="${x}" cy="${y}" r="8"/>`).join('')}<circle cx="84" cy="295" r="7"/></g>
    <circle cx="359" cy="451" r="24" fill="#113932" stroke="#ff976b" stroke-width="3"/><circle cx="359" cy="451" r="12" fill="#ff976b"/>
    <circle cx="209" cy="608" r="11" fill="#113932" stroke="#ff976b" stroke-width="4"/>
    <rect width="640" height="980" fill="url(#fade)"/>
  </svg>`
}
