// Alinhamento RGB + térmica por AprilTags (núcleo do ewolf-alinhamento-rgb-ir.html)
// Homografia: leva o retângulo W×H aos 4 cantos na RGB (ordem: sup. esq., sup. dir., inf. dir., inf. esq.)
function homography(W,H,pts){
 const src=[[0,0],[W,0],[W,H],[0,H]], A=[];
 src.forEach(([x,y],i)=>{const u=pts[i].x,v=pts[i].y;A.push([x,y,1,0,0,0,-u*x,-u*y,u],[0,0,0,x,y,1,-v*x,-v*y,v]);});
 for(let i=0;i<8;i++){let m=i;for(let j=i+1;j<8;j++)if(Math.abs(A[j][i])>Math.abs(A[m][i]))m=j;[A[i],A[m]]=[A[m],A[i]];
  if(Math.abs(A[i][i])<1e-9)throw new Error('Os quatro cantos precisam formar um quadrilátero.');
  for(let j=0;j<8;j++)if(j!==i){const f=A[j][i]/A[i][i];for(let k=i;k<9;k++)A[j][k]-=f*A[i][k];}}
 return [...A.map((r,i)=>r[8]/r[i]),1];
}
function bilinear(a,w,h,x,y,ch,c){
 const x0=Math.floor(x),y0=Math.floor(y),x1=Math.min(x0+1,w-1),y1=Math.min(y0+1,h-1),fx=x-x0,fy=y-y0,g=(i,j)=>a[(j*w+i)*ch+c];
 return (g(x0,y0)*(1-fx)+g(x1,y0)*fx)*(1-fy)+(g(x0,y1)*(1-fx)+g(x1,y1)*fx)*fy;
}
// Uma única reamostragem para cada imagem: G_IR = H_RGB · A_IR
function rectify(rgba,rw,rh,T,tw,th,H,W,Ht,al,fine){
 const k=rw/(al.real2ir*tw), out=new Uint8ClampedArray(W*Ht*4), temp=new Float32Array(W*Ht).fill(NaN);
 const cu=rw/2+al.ox+fine.x, cv=rh/2+al.oy+fine.y;
 for(let y=0;y<Ht;y++)for(let x=0;x<W;x++){
  const X=x+.5,Y=y+.5,z=H[6]*X+H[7]*Y+H[8],u=(H[0]*X+H[1]*Y+H[2])/z,v=(H[3]*X+H[4]*Y+H[5])/z,i=y*W+x;
  if(u>=0&&v>=0&&u<=rw-1&&v<=rh-1){for(let c=0;c<3;c++)out[i*4+c]=bilinear(rgba,rw,rh,u,v,4,c);}
  out[i*4+3]=255;
  const xi=(u-cu)/k+tw/2, yi=(v-cv)/k+th/2;
  if(xi>=0&&yi>=0&&xi<=tw-1&&yi<=th-1) temp[i]=bilinear(T,tw,th,xi,yi,1,0);
 }
 return {rgb:out,temp};
}
// Tags em sentido horário a partir do sup. esquerdo, com IDs crescentes (0,1,2,3 ou outra sequência)
function pickQuad(dets){
 if(dets.length!==4) throw new Error(`Detectei ${dets.length} tag(s). Deixe exatamente as 4 da placa visíveis.`);
 const q=[...dets].sort((a,b)=>a.id-b.id);
 if(new Set(q.map(d=>d.id)).size!==4) throw new Error('Há tags com o mesmo ID. Cada canto precisa de um ID diferente.');
 const C={x:q.reduce((s,d)=>s+d.center.x/4,0),y:q.reduce((s,d)=>s+d.center.y/4,0)};
 return q.map(d=>d.corners.reduce((a,b)=>Math.hypot(a.x-C.x,a.y-C.y)<=Math.hypot(b.x-C.x,b.y-C.y)?a:b));
}
function detectTags(M,rgba,w,h){
 const f=n=>M.cwrap(n,'number',[]);
 if(!M.ready_){f('atagjs_init')();M.ready_=true;}
 M.cwrap('atagjs_set_detector_options','number',Array(7).fill('number'))(2,0,1,1,0,0,0);
 const p=M.cwrap('atagjs_set_img_buffer','number',['number','number','number'])(w,h,w);
 for(let i=0;i<w*h;i++)M.HEAPU8[p+i]=(77*rgba[4*i]+150*rgba[4*i+1]+29*rgba[4*i+2])>>8;
 const ptr=f('atagjs_detect')(), len=M.getValue(ptr,'i32'); if(!len)return [];
 const s=M.getValue(ptr+4,'i32'); try{const r=JSON.parse(new TextDecoder().decode(M.HEAPU8.slice(s,s+len)));return Array.isArray(r)?r:[];}catch(e){return [];}
}
const STOPS=[[0,0,4],[66,10,104],[147,38,103],[221,81,58],[252,165,10],[252,255,164]];
let detector=null, drawId=0;
const getDetector=()=>detector||(detector=AprilTagWasm({wasmBinary:Uint8Array.from(atob(ATAG_WASM_B64),c=>c.charCodeAt(0))}));

function canvas(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c;}
function toBlob(rgba,w,h){
 const c=canvas(w,h);c.getContext('2d').putImageData(new ImageData(rgba,w,h),0,0);
 return new Promise((ok,no)=>c.toBlob(b=>b?ok(b):no(new Error('Falha ao gerar a imagem.')),'image/png'));
}
// NaN (fora do campo térmico) fica transparente
function colorize(temps,lo,hi){
 const px=new Uint8ClampedArray(temps.length*4);
 temps.forEach((t,i)=>{if(Number.isNaN(t))return;
  const v=Math.max(0,Math.min(1,(t-lo)/(hi-lo||1)))*5,k=Math.min(4,Math.floor(v)),f=v-k;
  for(let j=0;j<3;j++)px[i*4+j]=STOPS[k][j]*(1-f)+STOPS[k+1][j]*f;
  px[i*4+3]=255;});
 return px;
}

const GW=240,GH=180; // grade em que a placa é pintada = área entre as 4 tags

// frame = retorno do FlirParser.parse(file). Se o alinhamento falhar, devolve o motivo em `error`.
async function process(frame,rect={x:0,y:0,w:GW,h:GH}){
 if(!frame.rgb) return null;
 const {width:tw,height:th,temperatures:T}=frame.thermal;
 let lo=Infinity,hi=-Infinity;
 for(const t of T)if(Number.isFinite(t)){if(t<lo)lo=t;if(t>hi)hi=t;}
 const images={rgb:frame.rgb.getBlob(),ir:await toBlob(colorize(T,lo,hi),tw,th),error:null};
 try{
  const g=frame.geometry;
  if(!g||!(g.real2IR>0)||Math.abs(g.real2IR-1)<.01) throw new Error('O arquivo perdeu os dados de alinhamento da câmera. Use o original do cartão.');
  const bmp=await createImageBitmap(images.rgb,{imageOrientation:'none'});
  const rw=bmp.width,rh=bmp.height,ctx=canvas(rw,rh).getContext('2d',{willReadFrequently:true});
  ctx.drawImage(bmp,0,0);
  const rgba=ctx.getImageData(0,0,rw,rh).data;
  const P=pickQuad(detectTags(await getDetector(),rgba,rw,rh));
  const d=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  const aspect=(d(P[0],P[1])+d(P[3],P[2]))/(d(P[0],P[3])+d(P[1],P[2]));
  const W=1000,H=Math.max(1,Math.min(2000,Math.round(W/aspect)));
  const al={real2ir:g.real2IR,ox:g.offsetX,oy:g.offsetY},fine={x:0,y:0};
  const view=rectify(rgba,rw,rh,T,tw,th,homography(W,H,P),W,H,al,fine);
  images.rgbFix=await toBlob(view.rgb,W,H);
  images.irFix=await toBlob(colorize(view.temp,lo,hi),W,H);
  // Temperaturas já nas coordenadas da grade pintada: é com elas que a placa é avaliada
  // A área entre as tags vai exatamente para o retângulo que a placa ocupa na grade pintada
  const M=homography(rect.w,rect.h,P),{x,y}=rect;
  images.H=[M[0],M[1],M[2]-M[0]*x-M[1]*y,M[3],M[4],M[5]-M[3]*x-M[4]*y,M[6],M[7],1-M[6]*x-M[7]*y];
  images.rect=rect;images.aspect=aspect;
  // guardados para ler a temperatura de qualquer ponto na Análise
  images.thermal={t:Float32Array.from(T),w:tw,h:th};images.al=al;images.rw=rw;images.rh=rh;
  const grid=rectify(rgba,rw,rh,T,tw,th,images.H,GW,GH,al,fine);
  images.tempFix=Array.from(grid.temp,(t,i)=>{const gx=i%GW,gy=Math.floor(i/GW);
   return Number.isNaN(t)||gx<x||gy<y||gx>=x+rect.w||gy>=y+rect.h?null:t;});
 }catch(e){images.error=e.message;}
 return images;
}

// Leva as cores da grade (240×180) de volta para a perspectiva da foto original
function unwarp(colors,H,w,h,s){
 const [a,b,c,d,e,f,g,k,i]=H;
 const V=[e*i-f*k,c*k-b*i,b*f-c*e,f*g-d*i,a*i-c*g,c*d-a*f,d*k-e*g,b*g-a*k,a*e-b*d];
 const out=new ImageData(w,h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const u=(x+.5)/s,v=(y+.5)/s,z=V[6]*u+V[7]*v+V[8];
  const gx=(V[0]*u+V[1]*v+V[2])/z,gy=(V[3]*u+V[4]*v+V[5])/z;
  if(gx<0||gy<0||gx>=GW||gy>=GH)continue;
  const from=(Math.floor(gy)*GW+Math.floor(gx))*4;
  out.data.set(colors.data.subarray(from,from+4),(y*w+x)*4);
 }
 const c2=canvas(w,h);c2.getContext('2d').putImageData(out,0,0);
 return c2;
}

// (fx,fy) = posição na imagem exibida, de 0 a 1. Devolve temperatura e o que há naquele ponto
function probe(im,grid,readings,mode,view,fx,fy){
 const {t,w:tw,h:th}=im.thermal,{al,rw,rh,rect:r}=im;
 const k=rw/(al.real2ir*tw),cu=rw/2+al.ox,cv=rh/2+al.oy;
 let u,v,xi,yi;
 if(view==='fix'){
  const H=im.H,X=r.x+fx*r.w,Y=r.y+fy*r.h,z=H[6]*X+H[7]*Y+H[8];
  u=(H[0]*X+H[1]*Y+H[2])/z;v=(H[3]*X+H[4]*Y+H[5])/z;
 }else if(mode==='ir'){ // térmica crua
  xi=fx*tw;yi=fy*th;u=cu+(xi-tw/2)*k;v=cv+(yi-th/2)*k;
 }else{u=fx*rw;v=fy*rh;}
 if(xi===undefined){xi=(u-cu)/k+tw/2;yi=(v-cv)/k+th/2;}
 const temp=xi>=0&&yi>=0&&xi<=tw-1&&yi<=th-1?bilinear(t,tw,th,xi,yi,1,0):null;
 const [a,b,c,d,e,f,g,h,i]=im.H; // inversa: foto -> célula da grade
 const z=(d*h-e*g)*u+(b*g-a*h)*v+(a*e-b*d);
 const gx=((e*i-f*h)*u+(c*h-b*i)*v+(b*f-c*e))/z,gy=((f*g-d*i)*u+(a*i-c*g)*v+(c*d-a*f))/z;
 const cell=gx>=0&&gy>=0&&gx<GW&&gy<GH?grid[Math.floor(gy)*GW+Math.floor(gx)]:null;
 return {temp,irrelevant:cell==='IRRELEVANT',comp:readings.find(x=>x.componentId===cell)||null};
}

// Segurar o dedo: cruz móvel e quadro com a temperatura
function attachProbe(box){
 const area=box.querySelector('[data-area]'),canvasEl=area.querySelector('canvas');
 const line=css=>{const el=document.createElement('div');el.style.cssText='position:absolute;pointer-events:none;background:#fff;box-shadow:0 0 0 1px #000;display:none;'+css;area.appendChild(el);return el;};
 const vert=line('top:0;bottom:0;width:1px'),horiz=line('left:0;right:0;height:1px');
 const tip=document.createElement('div');
 tip.style.cssText='position:fixed;z-index:100;pointer-events:none;display:none;background:#030305;color:#fff;border-radius:10px;padding:8px 12px;font-size:14px;line-height:1.5;white-space:nowrap';
 document.body.appendChild(tip);
 let timer=null,active=false,start=null;
 const row=(text,color)=>{const el=document.createElement('div');el.textContent=text;if(color){el.style.color=color;el.style.fontWeight='700';}tip.appendChild(el);};
 const move=(px,py)=>{
  const b=canvasEl.getBoundingClientRect();
  const x=Math.max(0,Math.min(b.width-1,px-b.left)),y=Math.max(0,Math.min(b.height-1,py-b.top));
  const s=box.state,p=probe(s.images,s.grid,s.readings,s.mode,s.view,(x+.5)/b.width,(y+.5)/b.height);
  vert.style.left=x+'px';horiz.style.top=y+'px';
  vert.style.display=horiz.style.display=tip.style.display='block';
  const value=p.temp===null?'sem leitura':p.temp.toFixed(1)+' °C';
  tip.textContent='';
  if(p.comp){
   row(p.comp.componentName);row(`Máxima: ${p.comp.tMax} °C`);
   row(`No ponto: ${value}`,p.temp===null?null:p.temp>p.comp.tMax?'#ff5a5f':'#3ddc6b');
  }else{if(p.irrelevant)row('Irrelevante');row(value);}
  const w=tip.offsetWidth,h=tip.offsetHeight,top=b.top+y-h-60;
  tip.style.left=Math.max(8,Math.min(innerWidth-w-8,b.left+x-w/2))+'px';
  tip.style.top=(top>8?top:b.top+y+60)+'px';
 };
 const stop=()=>{clearTimeout(timer);active=false;vert.style.display=horiz.style.display=tip.style.display='none';};
 area.onpointerdown=e=>{
  if(!e.isPrimary)return stop();
  start={x:e.clientX,y:e.clientY};clearTimeout(timer);
  timer=setTimeout(()=>{active=true;move(start.x,start.y);},350);
 };
 window.addEventListener('pointermove',e=>{
  if(active)move(e.clientX,e.clientY);
  else if(start&&Math.hypot(e.clientX-start.x,e.clientY-start.y)>10)clearTimeout(timer); // era rolagem
 });
 ['pointerup','pointercancel','blur'].forEach(n=>window.addEventListener(n,stop));
 area.addEventListener('touchmove',e=>{if(active)e.preventDefault();},{passive:false});
 area.oncontextmenu=e=>e.preventDefault();
}

function buildBox(){
 const box=document.createElement('div');box.id='align-box';
 box.style.cssText='display:flex;flex-direction:column;gap:10px;flex:0 0 auto';
 box.innerHTML=`<div style="display:flex;gap:8px">${[['eval','Avaliada'],['rgb','RGB'],['ir','IR']].map(([m,n])=>`<button class="tool-btn" style="flex:1" data-mode="${m}">${n}</button>`).join('')}</div>
  <div data-area style="position:relative;overflow:hidden;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none"><canvas style="display:block;width:100%;height:auto"></canvas></div>
  <p class="field-hint" style="margin:0"></p>
  <div style="display:flex;gap:8px"><button class="tool-btn" style="flex:1" data-view-mode="fix">Vista Corrigida</button><button class="tool-btn" style="flex:1" data-view-mode="orig">Vista Original</button></div>`;
 document.getElementById('thermal-filter-wrap').before(box);
 attachProbe(box);
 return box;
}

// Chamar depois de renderThermalFilter: o canvas dele já contém as cores da avaliação
function show(images,grid,readings){
 const wrap=document.getElementById('thermal-filter-wrap'),legend=document.getElementById('thermal-filter-legend');
 let box=document.getElementById('align-box');
 drawId++;
 if(!images||!images.H){if(box)box.style.display='none';return;}
 box=box||buildBox();box.style.display='flex';
 const filter=document.getElementById('thermal-filter-canvas'),colors=filter.getContext('2d').getImageData(0,0,GW,GH);
 const painted=canvas(GW,GH);painted.getContext('2d').putImageData(colors,0,0);
 wrap.hidden=true;
 const out=box.querySelector('canvas'),views=box.querySelectorAll('[data-view-mode]'),tabs=box.querySelectorAll('[data-mode]');
 let mode='eval',view='fix';
 const draw=async()=>{
  const ready=!!images.thermal;
  box.state={images,grid,readings,mode,view};
  box.querySelector('[data-area]').style.pointerEvents=ready?'auto':'none';
  box.querySelector('.field-hint').textContent=ready?'Segure o dedo na imagem para ler a temperatura.':'Análise antiga: envie a foto de novo para ler a temperatura por ponto.';
  const id=++drawId,on=view==='fix';
  views.forEach(b=>b.classList.toggle('active',b.dataset.viewMode===view));
  tabs.forEach(b=>b.classList.toggle('active',b.dataset.mode===mode));
  legend.hidden=mode!=='eval';
  const blob=mode==='ir'?(on?images.irFix:images.ir):(on?images.rgbFix:images.rgb);
  const bmp=await createImageBitmap(blob,{imageOrientation:'none'});
  // IR sem correção tem 240×180: amplia para não desenhar um quadro minúsculo
  const W=Math.max(960,Math.min(1024,bmp.width)),H=Math.round(W*bmp.height/bmp.width);
  if(id!==drawId)return;
  out.width=W;out.height=H;
  const x=out.getContext('2d');x.drawImage(bmp,0,0,W,H);
  if(mode!=='eval')return;
  x.imageSmoothingEnabled=false;
  const r=images.rect||{x:0,y:0,w:GW,h:GH};
  if(on)x.drawImage(painted,r.x,r.y,r.w,r.h,0,0,W,H);
  else x.drawImage(unwarp(colors,images.H,W,H,W/bmp.width),0,0,W,H);
 };
 tabs.forEach(b=>b.onclick=()=>{mode=b.dataset.mode;draw();});
 views.forEach(b=>b.onclick=()=>{view=b.dataset.viewMode;draw();});
 draw();
}

window.EwolfAlign={process,show};
