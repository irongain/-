'use strict';
const APP_VERSION=9;
// Internal integer release ID stays compatible with v5. The display advances by .01 on every release.
function releaseLabel(release){return 'v'+(1+Math.floor(release/100))+'.'+String(release%100).padStart(2,'0')}
const $=id=>document.getElementById(id);
const fields=['f1','f2','f3','f4','f5','f6','f7','f8','f9'], historyFields=['f1','f2','f3','f4','f6','f7'];
const presets={f4:['제수변','소화전','공기변','이토변','관로'],f6:['주철(소프트)','DCIP','PE','STS','PVC'],f7:['50','80','100','150','200','300']};
const canvas=$('boardCanvas'),ctx=canvas.getContext('2d'),video=$('cameraVideo');
const formBoardCanvas=$('formBoardCanvas'),formBoardCtx=formBoardCanvas.getContext('2d');
let previewSignature='';
const DEFAULT_BOARD_POSITION='BL';
let loadedImg=null,originalData='',photoId=null,photoCreated=0,stream=null,facing='environment',opening=false,cameraEpoch=0,frame=0,position=DEFAULT_BOARD_POSITION,rel={x:.025,y:.975},box={x:0,y:0,w:0,h:0},drag=null,toastTimer,saveTimer,recordsEpoch=0,loadingEpoch=0,dbPromise,exportURL='';
let histories={},cameraDirection='auto',cameraRotation=0,lastFrameLabel='';
const BOARD_LABELS={f1:'공사명',f2:'공사구간',f3:'일 자',f4:'시설물명',f5:'측점번호',f6:'관종',f7:'관경',f8:'이격거리',f9:'심도'};
const OPTIONAL_FIELDS=['f2','f4','f6','f7','f8','f9'];
function normalizeBoardFormat(raw){
 const layout=raw?.layout==='pipe'?'pipe':'standard';
 const defaults=layout==='pipe'?['f2','f4','f8']:[];
 const hidden=Array.isArray(raw?.hidden)?OPTIONAL_FIELDS.filter(id=>raw.hidden.includes(id)):defaults;
 return {layout,hidden};
}
let boardFormat=normalizeBoardFormat();
function boardFormatName(format){return format.layout==='pipe'?'배전·관로형':'일반형'}
function shownField(id,format){return !format.hidden.includes(id)}
function updateBoardFormatUI(){
 $('boardLayout').value=boardFormat.layout;
 for(const el of document.querySelectorAll('[data-board-field]'))el.checked=shownField(el.dataset.boardField,boardFormat);
 for(const el of document.querySelectorAll('[data-field-wrapper]'))el.hidden=!shownField(el.dataset.fieldWrapper,boardFormat);
 for(const pair of document.querySelectorAll('[data-field-pair]')){
  const count=Array.from(pair.children).filter(el=>!el.hidden).length;
  pair.hidden=count===0;pair.classList.toggle('single-visible',count===1);
 }
}

const readLocal=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key)||'null')??fallback}catch{return fallback}};
function putLocal(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true}catch{return false}}
function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,3600)}
function today(){const t=new Date();return [t.getFullYear(),String(t.getMonth()+1).padStart(2,'0'),String(t.getDate()).padStart(2,'0')].join('.')}
const formValues=()=>Object.fromEntries(fields.map(id=>[id,$(id).value]));
function resetBoardPosition(){position=DEFAULT_BOARD_POSITION;rel={x:.025,y:.975};drag=null}
function currentState(){return {fields:formValues(),format:normalizeBoardFormat(boardFormat),position,rel:{...rel},scale:Number($('boardScale').value)}}
function updateButtons(){for(const b of document.querySelectorAll('[data-pos]'))b.classList.toggle('active',b.dataset.pos===position);$('scaleLabel').textContent=$('boardScale').value+'%';$('pointDisplay').textContent=$('f5').value||'미입력'}
// Screen orientation controls the JPEG geometry, not just the appearance of the preview.
function screenDirection(){return matchMedia('(orientation: landscape)').matches?'landscape':'portrait'}
function desiredCameraDirection(){return cameraDirection==='auto'?screenDirection():cameraDirection}
function useMobileTabs(){return matchMedia('(max-width:760px), (orientation:landscape) and (max-width:1100px) and (max-height:650px)').matches}
function cameraGeometry(sw,sh,direction,rotation=0,max=2048){
 if(!sw||!sh)return null;
 const angle=((rotation%360)+360)%360;
 const swap=angle===90||angle===270,ow=swap?sh:sw,oh=swap?sw:sh;
 // A fixed 4:3 (or 3:4) crop with uniform scale. Never stretch either axis.
 const long=Math.max(4,Math.floor(max/4)*4),short=long*3/4;
 const w=direction==='landscape'?long:short,h=direction==='landscape'?short:long;
 const scale=Math.max(w/ow,h/oh),cw=w/scale,ch=h/scale;
 return {sw,sh,w,h,angle,scale,cropped:cw<ow-.01||ch<oh-.01,upscaled:scale>1.001};
}
function currentCameraGeometry(max=2048){return cameraGeometry(video.videoWidth,video.videoHeight,desiredCameraDirection(),cameraRotation,max)}
function cameraFrameLabel(g){
 const notes=[g.cropped?'중앙 영역 촬영':'',g.upscaled?'확대 저장':''].filter(Boolean);
 return (g.w>g.h?'가로':'세로')+' · '+g.w+' × '+g.h+' px'+(notes.length?' ('+notes.join(' · ')+')':'');
}
function paintCameraFrame(context,source,g){
 context.save();context.translate(g.w/2,g.h/2);context.rotate(g.angle*Math.PI/180);
 context.scale(g.scale,g.scale);
 context.drawImage(source,-g.sw/2,-g.sh/2,g.sw,g.sh);
 context.restore();
}
function cameraSnapshot(){
 const g=currentCameraGeometry();if(!g)throw new Error('카메라가 준비되지 않았습니다.');
 const c=document.createElement('canvas');c.width=g.w;c.height=g.h;
 paintCameraFrame(c.getContext('2d'),video,g);
 return c.toDataURL('image/jpeg',.92);
}
function updateOrientationUI(g){
 for(const b of document.querySelectorAll('[data-orientation]')){const active=b.dataset.orientation===cameraDirection;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active))}
 $('rotateCamera').hidden=!stream;
 let label='';
 if(g){label=cameraFrameLabel(g)}
 else if(loadedImg){let w=loadedImg.naturalWidth,h=loadedImg.naturalHeight;label=(w>h?'가로':w<h?'세로':'정사각형')+' · '+w+' × '+h+' px'}
 else label='촬영 방향: '+(cameraDirection==='auto'?'자동 ('+(desiredCameraDirection()==='landscape'?'가로':'세로')+')':cameraDirection==='landscape'?'가로':'세로');
 if(label!==lastFrameLabel){$('frameInfo').textContent=label;lastFrameLabel=label}
}
function updateMode(){
 const live=!!stream, hasPhoto=!!loadedImg;
 $('livePill').hidden=!live;$('cameraActions').hidden=!live;$('startCamera').parentElement.hidden=live;$('saveActions').hidden=live||!hasPhoto;
 $('previewHelp').hidden=live||hasPhoto;$('nativeBtn').hidden=live;
 $('cameraStatus').textContent=live?'보드판을 배치한 후 촬영하세요.':hasPhoto?'사진 위 보드판을 이동하거나 정보를 수정하세요.':'사진을 불러오거나 카메라를 실행하세요.';
 $('editBanner').hidden=!photoId;$('editBannerText').textContent=photoId?'사진 편집 중 · '+($('f5').value||'측점 미입력'):'';
 $('editStatus').textContent=photoId?'사진함에 기록됨':'';
 updateButtons();
 updateOrientationUI(stream?currentCameraGeometry():null);
 updateBoardFormatUI();
 renderFormBoardPreview();
}
function remember(id){if(!historyFields.includes(id))return;const v=$(id).value.trim();if(!v)return;histories[id]=[v,...(histories[id]||[]).filter(x=>x!==v)].slice(0,30);renderSelect(id);putLocal('fieldBoardHistoryV1',histories)}
function renderSelect(id){const el=$('sel-'+id),label=id==='f1'||id==='f2'?'이전 기록':id==='f3'?'최근':'목록';el.replaceChildren(new Option(label,''));for(const value of histories[id]||[])el.add(new Option(value,value));}
function persistConfig(){const ok=putLocal('fieldBoardConfigV1',{...currentState(),roomCode:$('roomCode').value,cameraDirection});$('formStatus').textContent=ok?'자동 저장':'저장 불가';return ok;}
function changed(){persistConfig();updateMode();if(!stream)draw();clearTimeout(saveTimer);if(photoId)saveTimer=setTimeout(()=>commitPhoto(),240)}
function openDB(){if(!dbPromise){dbPromise=new Promise((resolve,reject)=>{const req=indexedDB.open('FieldBoardPhotosV1',1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('photos'))req.result.createObjectStore('photos',{keyPath:'id'})};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>reject(new Error('데이터베이스가 다른 창에서 사용 중입니다.'))}).catch(e=>{dbPromise=null;throw e})}return dbPromise}
async function writeRecord(record){const db=await openDB();return new Promise((resolve,reject)=>{const tx=db.transaction('photos','readwrite');tx.objectStore('photos').put(record);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error('저장 취소'))})}
async function allRecords(){const db=await openDB();return new Promise((resolve,reject)=>{const req=db.transaction('photos','readonly').objectStore('photos').getAll();req.onsuccess=()=>resolve(req.result.sort((a,b)=>b.createdAt-a.createdAt));req.onerror=()=>reject(req.error)})}
async function removeRecord(id){const db=await openDB();return new Promise((resolve,reject)=>{const tx=db.transaction('photos','readwrite');tx.objectStore('photos').delete(id);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error('삭제 취소'))})}
let commitQueue=Promise.resolve(),thumb='';
function commitPhoto(){
 clearTimeout(saveTimer);if(!photoId||!originalData)return Promise.resolve();
 const record={id:photoId,createdAt:photoCreated,updatedAt:Date.now(),originalData,thumb,...currentState()};
 // Serialize writes so a fast edit or a new capture cannot replace another record.
 commitQueue=commitQueue.catch(()=>{}).then(()=>writeRecord(record)).then(()=>{if(photoId===record.id)$('editStatus').textContent='사진함에 기록됨';renderRecords()}).catch(()=>{if(photoId===record.id)$('editStatus').textContent='사진함 저장 실패';toast('사진함에 저장하지 못했습니다. 사진 저장 / 공유를 이용하세요.')});
 return commitQueue;
}
function snapshot(src,max=2048,quality=.92){const w=src.videoWidth||src.naturalWidth||src.width,h=src.videoHeight||src.naturalHeight||src.height;if(!w||!h)throw new Error('이미지 크기를 확인할 수 없습니다.');const c=document.createElement('canvas'),r=Math.min(1,max/Math.max(w,h));c.width=Math.max(1,Math.round(w*r));c.height=Math.max(1,Math.round(h*r));const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(src,0,0,c.width,c.height);return c.toDataURL('image/jpeg',quality)}
function decode(src){return new Promise((res,rej)=>{const image=new Image();image.onload=()=>res(image);image.onerror=()=>rej(new Error('사진 형식을 읽을 수 없습니다.'));image.src=src})}
function stopCamera({redraw=true}={}){cameraEpoch++;opening=false;if(stream){for(const track of stream.getTracks())track.stop()}stream=null;video.pause();video.srcObject=null;video.hidden=true;cancelAnimationFrame(frame);$('startCamera').disabled=false;if(redraw){updateMode();draw()}}
async function startCamera(){
 if(opening||stream)return;
 if(!navigator.mediaDevices?.getUserMedia){toast('실시간 카메라를 지원하지 않는 환경입니다. 기본 카메라로 촬영하세요.');$('nativeCamera').click();return}
 cameraRotation=0;opening=true;const request=++cameraEpoch;$('startCamera').disabled=true;$('cameraStatus').textContent='카메라 권한을 요청하고 있습니다.';
 try{
  const next=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:facing},width:{ideal:2048},height:{ideal:1536},aspectRatio:{ideal:4/3}},audio:false});
  if(request!==cameraEpoch){next.getTracks().forEach(t=>t.stop());return}
  await commitPhoto();if(request!==cameraEpoch){next.getTracks().forEach(t=>t.stop());return}
  stream=next;video.hidden=false;video.srcObject=next;await video.play();if(request!==cameraEpoch)return;
  if(loadedImg)resetBoardPosition();
  loadedImg=null;originalData='';photoId=null;thumb='';loadingEpoch++;updateMode();renderRecords();animate();
 }catch(e){if(request!==cameraEpoch)return;stopCamera();toast('카메라를 열 수 없습니다. Safari 설정의 카메라 권한을 확인하거나 기본 카메라를 이용하세요.')}
 finally{if(request===cameraEpoch){opening=false;$('startCamera').disabled=false}}
}
function animate(){if(!stream)return;if(video.readyState>=2&&video.videoWidth&&video.videoHeight)draw();frame=requestAnimationFrame(animate)}
async function importFile(input){const file=input.files?.[0];input.value='';if(!file)return;const epoch=++loadingEpoch;await commitPhoto();if(epoch!==loadingEpoch)return;stopCamera();try{const url=URL.createObjectURL(file);let img;try{img=await decode(url)}finally{URL.revokeObjectURL(url)}if(epoch!==loadingEpoch)return;const data=snapshot(img);if(loadedImg)resetBoardPosition();await acceptPhoto(data,epoch)}catch{toast('사진을 불러오지 못했습니다. JPG 또는 PNG를 선택하거나 기본 카메라로 다시 촬영하세요.')}}
async function acceptPhoto(data,epoch=++loadingEpoch){const image=await decode(data);if(epoch!==loadingEpoch)return;loadedImg=image;originalData=data;thumb=snapshot(image,340,.7);photoCreated=Date.now();photoId=globalThis.crypto?.randomUUID?.()||('photo-'+photoCreated+'-'+Math.random().toString(36).slice(2));historyFields.forEach(remember);updateMode();draw();await commitPhoto()}
async function capture(){if(!stream||video.readyState<2){toast('카메라가 준비될 때까지 기다려 주세요.');return}try{const data=cameraSnapshot();stopCamera({redraw:false});await acceptPhoto(data);toast('촬영했습니다. 사진 저장 / 공유를 눌러 보관하세요.')}catch{toast('촬영에 실패했습니다. 다시 시도하세요.')}}
function newPhoto(){commitPhoto();loadingEpoch++;stopCamera({redraw:false});resetBoardPosition();loadedImg=null;originalData='';thumb='';photoId=null;updateMode();draw();renderRecords()}
async function restoreRecord(id,tab='camera'){let epoch=++loadingEpoch;await commitPhoto();if(epoch!==loadingEpoch)return;stopCamera({redraw:false});try{const rec=(await allRecords()).find(r=>r.id===id);if(!rec||epoch!==loadingEpoch)return;const img=await decode(rec.originalData);if(epoch!==loadingEpoch)return;for(const key of fields)if(rec.fields[key]!==undefined)$(key).value=rec.fields[key];boardFormat=normalizeBoardFormat(rec.format);position=rec.position||'TL';rel=rec.rel||{x:.025,y:.025};$('boardScale').value=rec.scale||44;photoId=rec.id;photoCreated=rec.createdAt;originalData=rec.originalData;thumb=rec.thumb;loadedImg=img;persistConfig();updateMode();draw();renderRecords();showTab(tab)}catch{toast('사진 기록을 불러오지 못했습니다.')}}
async function renderRecords(){
 const epoch=++recordsEpoch;let records;try{records=await allRecords()}catch{$('storage-note')?.remove();if(epoch===recordsEpoch)$('emptyRecords').querySelector('strong').textContent='사진함에 접근할 수 없습니다.';return}if(epoch!==recordsEpoch)return;
 $('photoCount').textContent=records.length;const kw=$('photoSearch').value.trim().toLowerCase();const list=records.filter(r=>!kw||Object.values(r.fields).join(' ').toLowerCase().includes(kw));$('recordsGrid').replaceChildren();$('emptyRecords').hidden=list.length>0;$('emptyRecords').querySelector('strong').textContent=records.length?'검색 결과가 없습니다.':'아직 기록된 사진이 없습니다.';
 for(const rec of list){const f=rec.fields;const item=document.createElement('article');item.className='record'+(rec.id===photoId?' selected':'');const btn=document.createElement('button');btn.className='record-open';btn.type='button';btn.onclick=()=>withUpdateBusy(()=>restoreRecord(rec.id));const img=document.createElement('img');img.src=rec.thumb||rec.originalData;img.alt=(f.f5||'측점 미입력')+' 현장 사진';img.loading='lazy';const info=document.createElement('div');info.className='record-text';const point=document.createElement('strong');point.textContent=f.f5||'측점 미입력';const spec=document.createElement('span');const format=normalizeBoardFormat(rec.format);spec.textContent=[shownField('f4',format)?f.f4:'',shownField('f6',format)?f.f6:'',shownField('f7',format)&&f.f7?'D'+f.f7.replace(/\r?\n/g,' / '):''].filter(Boolean).join(' · ');const date=document.createElement('span');date.textContent=[f.f3,f.f2].filter(Boolean).join(' · ');info.append(point,spec,date);btn.append(img,info);const del=document.createElement('button');del.className='delete-record';del.textContent='×';del.setAttribute('aria-label',point.textContent+' 사진 삭제');del.onclick=async()=>{if(!confirm('이 사진 기록을 삭제할까요? 별도로 저장한 JPG는 삭제되지 않습니다.'))return;try{await commitPhoto();if(rec.id===photoId){photoId=null;clearTimeout(saveTimer);updateMode()}await removeRecord(rec.id);renderRecords();toast('사진함에서 삭제했습니다.')}catch{toast('삭제하지 못했습니다.')}};const edit=document.createElement('button');edit.type='button';edit.className='secondary record-edit';edit.textContent='보드판 수정';edit.setAttribute('aria-label',point.textContent+' 보드판 수정');edit.onclick=()=>withUpdateBusy(()=>restoreRecord(rec.id,'form'));item.append(btn,edit,del);$('recordsGrid').append(item)}
}
// Both final photo composition and the form preview use exactly the same
// layout, text fitting, labels and grid lines. Neither canvas changes form data.
function fitText(context,value,x,y,maxW,maxFont){
 const text=String(value??'');if(!text)return;
 let size=maxFont;context.font='bold '+size+'px "Apple SD Gothic Neo","Malgun Gothic",sans-serif';
 const width=context.measureText(text).width;
 if(width>maxW){size=Math.max(5,size*maxW/width);context.font='bold '+size+'px "Apple SD Gothic Neo","Malgun Gothic",sans-serif'}
 context.fillText(text,x,y,maxW);
}
function wrapTitle(context,str,width,font){
 context.font='bold '+font+'px "Apple SD Gothic Neo","Malgun Gothic",sans-serif';
 if(context.measureText(str).width<=width||str.length<2)return[str];
 let split=Math.ceil(str.length/2),sp=str.lastIndexOf(' ',split+3);
 if(sp>3&&sp<str.length-3)split=sp;
 return[str.slice(0,split).trim(),str.slice(split).trim()];
}
// The layout is computed from the visible fields and the number of explicit
// value lines. These same rows determine height, grid and text in both canvases.
function valueLines(value){return String(value??'').replace(/\r\n?/g,'\n').split('\n')}
function boardRows(v,format){
 const rows=[];
 const push=(...ids)=>{
  const visible=ids.filter(id=>shownField(id,format));
  if(!visible.length)return;
  const first=visible[0]==='f1';
  const lines=Math.max(1,...visible.map(id=>valueLines(v[id]).length));
  rows.push({ids:visible,units:first?Math.max(1.65,1+.8*(lines-1)):1+.8*(lines-1),first});
 };
 push('f1');push('f2');push('f3');push('f4');push('f5');
 if(format.layout==='pipe'){push('f6');push('f8');push('f7','f9')}
 else {push('f6','f7');push('f8','f9')}
 return rows;
}
function boardHeight(width,v,format=boardFormat){return width*.095*boardRows(v,format).reduce((n,r)=>n+r.units,0)}
function renderBoard(context,bx,by,bw,v,format=boardFormat){
 const row=bw*.095,rows=boardRows(v,format),bh=boardHeight(bw,v,format);
 const pipe=format.layout==='pipe';
 const c1=bw*(pipe ? .22 : .25),c3=bw*(pipe ? .42 : .62),c4=bw*(pipe ? .55 : .78);
 context.save();
 context.fillStyle='#fff';context.fillRect(bx,by,bw,bh);
 context.strokeStyle='#000';context.lineWidth=Math.max(1,bw*.0034);
 context.strokeRect(bx,by,bw,bh);context.beginPath();
 context.moveTo(bx+c1,by);context.lineTo(bx+c1,by+bh);
 let offset=0;
 for(const r of rows){
  const height=row*r.units;
  if(offset>0){context.moveTo(bx,by+offset);context.lineTo(bx+bw,by+offset)}
  if(r.ids.length===2){for(const c of [c3,c4]){context.moveTo(bx+c,by+offset);context.lineTo(bx+c,by+offset+height)}}
  offset+=height;
 }
 context.stroke();
 context.fillStyle='#111';context.textAlign='left';context.textBaseline='middle';
 const font=row*.55,pad=bw*.018;
 const ft=(s,x,y,width)=>fitText(context,s,bx+x+pad,by+y,width-2*pad,font);
 const cell=(id,labelX,labelW,valueX,valueW,top,height,isTitle)=>{
  ft(BOARD_LABELS[id],labelX,top+height/2,labelW);
  let lines=valueLines(v[id]);
  if(isTitle&&lines.length===1)lines=wrapTitle(context,lines[0],valueW-2*pad,font);
  lines.forEach((line,i)=>ft(line,valueX,top+height*(i+.5)/lines.length,valueW));
 };
 offset=0;
 for(const r of rows){
  const height=row*r.units;
  if(r.ids.length===2){
   cell(r.ids[0],0,c1,c1,c3-c1,offset,height,false);
   cell(r.ids[1],c3,c4-c3,c4,bw-c4,offset,height,false);
  }else cell(r.ids[0],0,c1,c1,bw-c1,offset,height,r.first);
  offset+=height;
 }
 context.restore();
}
function renderFormBoardPreview(){
 if(!formBoardCtx)return;
 const v=formValues(),signature=JSON.stringify([v,boardFormat]);
 if(signature===previewSignature&&formBoardCanvas.width>0)return;
 previewSignature=signature;
 const width=800,padding=4;
 formBoardCanvas.width=width+padding*2;
 formBoardCanvas.height=Math.ceil(boardHeight(width,v))+padding*2;
 formBoardCtx.clearRect(0,0,formBoardCanvas.width,formBoardCanvas.height);
 renderBoard(formBoardCtx,padding,padding,width,v);
 formBoardCanvas.setAttribute('aria-label','보드판 미리보기. '+boardFormatName(boardFormat)+' · '+fields.filter(id=>shownField(id,boardFormat)).map(id=>BOARD_LABELS[id]+' '+(v[id]||'미입력')).join(' · '));
}
function initializeFormPreviewSize(){
 const header=document.querySelector('.app-header');
 const update=()=>{
  if(header)document.documentElement.style.setProperty('--app-header-h',Math.ceil(header.getBoundingClientRect().height)+'px');
  const vh=window.visualViewport?.height||window.innerHeight;
  if(vh)document.documentElement.style.setProperty('--form-preview-height',Math.min(220,Math.max(88,Math.round(vh*.26)))+'px');
 };
 update();window.addEventListener('resize',update);
 window.visualViewport?.addEventListener('resize',update);
 if(header&&'ResizeObserver' in window)new ResizeObserver(update).observe(header);
}
function draw(){
 const full=stream&&video.readyState>=2?currentCameraGeometry():null;
 const g=full?currentCameraGeometry(1280):null;
 const source=g?video:loadedImg;
 if(stream&&!g)return;
 let w=g?g.w:source?(source.naturalWidth||source.width):800,h=g?g.h:source?(source.naturalHeight||source.height):540;
 const limit=Math.min(1,2048/Math.max(w,h));w=Math.max(1,Math.round(w*limit));h=Math.max(1,Math.round(h*limit));
 if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
 if(g){paintCameraFrame(ctx,video,g);const label=cameraFrameLabel(full);if(label!==lastFrameLabel){$('frameInfo').textContent=label;lastFrameLabel=label}}
 else if(source)ctx.drawImage(source,0,0,w,h);else{ctx.fillStyle='#30483b';ctx.fillRect(0,0,w,h);ctx.strokeStyle='#536b5d';ctx.lineWidth=1;for(let i=0;i<=w;i+=40){ctx.beginPath();ctx.moveTo(i,0);ctx.lineTo(i,h);ctx.stroke()}for(let i=0;i<=h;i+=40){ctx.beginPath();ctx.moveTo(0,i);ctx.lineTo(w,i);ctx.stroke()}}
 const values=formValues();
 const bw=Math.min(w*Number($('boardScale').value)/100,h*.96/boardHeight(1,values)),bh=boardHeight(bw,values);
 let bx=rel.x*w,by=rel.y*h;
 if(position!=='CUSTOM'){bx=position.endsWith('R')?w-bw-w*.025:w*.025;by=position.startsWith('B')?h-bh-h*.025:h*.025}
 bx=Math.max(0,Math.min(w-bw,bx));by=Math.max(0,Math.min(h-bh,by));box={x:bx,y:by,w:bw,h:bh};rel={x:bx/w,y:by/h};
 renderBoard(ctx,bx,by,bw,values);
}
function coordinates(e){const r=canvas.getBoundingClientRect();return{x:(e.clientX-r.left)*canvas.width/r.width,y:(e.clientY-r.top)*canvas.height/r.height}}
canvas.addEventListener('pointerdown',e=>{const p=coordinates(e);if(p.x>=box.x&&p.x<=box.x+box.w&&p.y>=box.y&&p.y<=box.y+box.h){drag={x:p.x-box.x,y:p.y-box.y,id:e.pointerId};canvas.setPointerCapture?.(e.pointerId);e.preventDefault()}});
canvas.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;const p=coordinates(e);position='CUSTOM';rel={x:Math.max(0,Math.min(canvas.width-box.w,p.x-drag.x))/canvas.width,y:Math.max(0,Math.min(canvas.height-box.h,p.y-drag.y))/canvas.height};draw();updateButtons()});
function release(e){if(drag&&drag.id===e.pointerId){drag=null;changed()}}
canvas.addEventListener('pointerup',release);canvas.addEventListener('pointercancel',release);
function increment(){const el=$('f5');if(!/\d/.test(el.value)){el.value=(el.value?el.value+'-':'')+'001'}else el.value=el.value.replace(/(\d+)(?!.*\d)/,(m)=>String(Number(m)+1).padStart(m.length,'0'));changed()}
function nameFile(){return ($('f5').value.trim()||'보드판').replace(/[^a-zA-Z0-9가-힣_-]/g,'_')+'.jpg'}
function exportFallback(blob,name){if(exportURL)URL.revokeObjectURL(exportURL);exportURL=URL.createObjectURL(blob);$('exportImage').src=exportURL;$('exportDownload').href=exportURL;$('exportDownload').download=name;$('imageDialog').showModal()}
function saveFinal(){
 if(!loadedImg||stream)return;
 historyFields.forEach(remember);commitPhoto();draw();
 try{
  // Make the JPEG synchronously so iOS Web Share retains the user's tap activation.
  const data=canvas.toDataURL('image/jpeg',.95);const raw=atob(data.split(',')[1]);const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));const name=nameFile();const file=new File([bytes],name,{type:'image/jpeg'});
  if(navigator.share&&navigator.canShare?.({files:[file]})){navigator.share({files:[file],title:name}).catch(e=>{if(e.name!=='AbortError')exportFallback(file,name)})}
  else exportFallback(file,name);
 }catch{toast('JPG를 만들지 못했습니다. 다시 시도하세요.')}
}
function showTab(tab){document.querySelector('.app').dataset.tab=tab;for(const b of document.querySelectorAll('[data-tab]')){const selected=b.dataset.tab===tab;b.classList.toggle('selected',selected);if(selected)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')}if(tab==='records')renderRecords();if(tab==='form')renderFormBoardPreview();if(tab!=='camera'&&useMobileTabs()&&(stream||opening))stopCamera();if(!useMobileTabs()&&tab==='form')$('formPanel').scrollIntoView({block:'start',behavior:'instant'});else window.scrollTo({top:0,behavior:'instant'})}
// Named templates are board data only. They do not contain photos and use their own
// localStorage key so existing photo and field-history storage remains unchanged.
const TEMPLATE_KEY='fieldBoardTemplatesV1',TEMPLATE_FORMAT='field-board-templates';
let boardTemplates=[];
const templateNameKey=name=>String(name).trim().toLocaleLowerCase('ko-KR');
function templateId(){return globalThis.crypto?.randomUUID?.()||('template-'+Date.now()+'-'+Math.random().toString(36).slice(2))}
function normalizeTemplate(raw){
 if(!raw||typeof raw!=='object'||typeof raw.name!=='string'||!raw.name.trim()||raw.name.trim().length>100||!raw.fields||typeof raw.fields!=='object')return null;
 const cleanFields={};for(const key of fields){const v=raw.fields[key];if(typeof v!=='string')return null;cleanFields[key]=v}
 const position=['TL','TR','BL','BR','CUSTOM'].includes(raw.position)?raw.position:'TL';
 const clamp=(n,min,max,fallback)=>Number.isFinite(Number(n))?Math.max(min,Math.min(max,Number(n))):fallback;
 return {id:typeof raw.id==='string'&&raw.id?raw.id:templateId(),name:raw.name.trim(),fields:cleanFields,format:normalizeBoardFormat(raw.format),position,rel:{x:clamp(raw.rel?.x,0,1,.025),y:clamp(raw.rel?.y,0,1,.025)},scale:clamp(raw.scale,15,85,44),createdAt:Number.isFinite(raw.createdAt)?raw.createdAt:Date.now(),updatedAt:Number.isFinite(raw.updatedAt)?raw.updatedAt:Date.now()};
}
function templateForLoad(template,useToday,clearPoint,dateValue){
 const values={...template.fields};
 if(useToday)values.f3=dateValue;
 if(clearPoint)values.f5='';
 return {fields:values,format:normalizeBoardFormat(template.format),position:template.position,rel:{...template.rel},scale:template.scale};
}
function uniqueTemplateName(name,existing){
 const keys=new Set(existing.map(t=>templateNameKey(t.name)));if(!keys.has(templateNameKey(name)))return name;
 let i=2;while(true){const suffix=' ('+i+')',candidate=name.slice(0,100-suffix.length)+suffix;if(!keys.has(templateNameKey(candidate)))return candidate;i++}
}
function templateMessage(message,error=false){$('templateStatus').textContent=message;$('templateStatus').classList.toggle('error',error)}
function loadTemplateStorage(){
 const raw=readLocal(TEMPLATE_KEY,[]),seenIds=new Set();
 boardTemplates=Array.isArray(raw)?raw.map(normalizeTemplate).filter(t=>{if(!t||seenIds.has(t.id))return false;seenIds.add(t.id);return true}):[];
}
function captureTemplate(name,existing){
 const t=Date.now();
 return {id:existing?.id||templateId(),name,...currentState(),createdAt:existing?.createdAt||t,updatedAt:t};
}
function selectedTemplate(){return boardTemplates.find(t=>t.id===$('templateSelect').value)}
function selectedTemplateDetails(){
 const t=selectedTemplate(),present=!!t;
 $('templateEmpty').hidden=present||boardTemplates.length>0;
 $('templateSummary').hidden=!present;
 $('templateSummary').replaceChildren();
 for(const id of ['applyTemplate','updateTemplate','deleteTemplate'])$(id).disabled=!present;
 $('exportTemplates').disabled=!boardTemplates.length;
 if(!t)return;
 const f=t.fields,posLabel={TL:'좌상단',TR:'우상단',BL:'좌하단',BR:'우하단',CUSTOM:'수동 지정'};
 const format=normalizeBoardFormat(t.format);
 const data=[['형식',boardFormatName(format)],...fields.filter(id=>shownField(id,format)).map(id=>[BOARD_LABELS[id],f[id]]),['보드판',posLabel[t.position]+' · '+t.scale+'%']];
 for(const [label,value] of data){const cell=document.createElement('div'),key=document.createElement('span'),v=document.createElement('strong');key.textContent=label;v.textContent=value||'미입력';cell.append(key,v);$('templateSummary').append(cell)}
}
function renderTemplates(preferredId){
 const select=$('templateSelect'),current=preferredId===undefined?select.value:preferredId;
 const ordered=[...boardTemplates].sort((a,b)=>b.updatedAt-a.updatedAt||a.name.localeCompare(b.name,'ko'));
 select.replaceChildren(new Option(ordered.length?'서식 선택':'저장된 서식 없음',''));
 for(const t of ordered)select.add(new Option(t.name,t.id));
 const selected=ordered.find(t=>t.id===current)||ordered[0];select.value=selected?.id||'';select.disabled=!ordered.length;
 $('templateCountCamera').textContent=String(ordered.length);$('templateCountForm').textContent=String(ordered.length);$('templateCountDialog').textContent=ordered.length+'개';
 selectedTemplateDetails();
}
function persistTemplates(next,preferredId){
 if(!putLocal(TEMPLATE_KEY,next)){templateMessage('서식을 저장하지 못했습니다. 기기의 저장공간이나 Safari 설정을 확인하세요.',true);return false}
 boardTemplates=next;renderTemplates(preferredId);return true;
}
function openTemplates(){
 $('templateName').value=($('f2').value.trim()||$('f1').value.trim()).slice(0,100);
 $('templateUseToday').checked=true;$('templateClearPoint').checked=true;
 templateMessage('');renderTemplates();
 $('templateDialog').showModal();
}
function saveTemplate(){
 const name=$('templateName').value.trim();
 if(!name){templateMessage('서식 이름을 입력하세요.',true);$('templateName').focus();return}
 if(boardTemplates.some(t=>templateNameKey(t.name)===templateNameKey(name))){templateMessage('이미 같은 이름의 서식이 있습니다. 다른 이름을 입력하거나 선택한 서식을 덮어쓰세요.',true);return}
 const t=captureTemplate(name);if(persistTemplates([...boardTemplates,t],t.id))templateMessage('「'+name+'」 서식을 저장했습니다.');
}
function applyTemplate(){
 const t=selectedTemplate();if(!t)return;
 if(photoId&&!confirm('현재 편집 중인 사진의 보드판 정보도 이 서식으로 변경됩니다. 적용할까요?'))return;
 const plan=templateForLoad(t,$('templateUseToday').checked,$('templateClearPoint').checked,today());
 for(const key of fields)$(key).value=plan.fields[key];
 boardFormat=normalizeBoardFormat(plan.format);position=plan.position;rel={...plan.rel};$('boardScale').value=plan.scale;
 historyFields.forEach(remember);changed();if(stream)draw();
 $('templateDialog').close();
 toast('「'+t.name+'」 서식을 적용했습니다.'+(plan.fields.f5?'':' 측점번호를 입력하세요.'));
}
function updateTemplate(){
 const t=selectedTemplate();if(!t||!confirm('「'+t.name+'」 서식을 현재 보드판 내용으로 덮어쓸까요?'))return;
 const next=captureTemplate(t.name,t);
 if(persistTemplates(boardTemplates.map(x=>x.id===t.id?next:x),t.id))templateMessage('「'+t.name+'」 서식을 수정했습니다.');
}
function deleteTemplate(){
 const t=selectedTemplate();if(!t||!confirm('「'+t.name+'」 서식을 삭제할까요? 기존 촬영 사진은 삭제되지 않습니다.'))return;
 if(persistTemplates(boardTemplates.filter(x=>x.id!==t.id),''))templateMessage('「'+t.name+'」 서식을 삭제했습니다.');
}
function downloadTemplateBackup(blob,name){
 const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
 templateMessage('백업 파일 다운로드를 요청했습니다. 저장 위치를 확인하세요.');
}
function exportTemplates(){
 if(!boardTemplates.length){templateMessage('백업할 서식이 없습니다.',true);return}
 const raw=JSON.stringify({format:TEMPLATE_FORMAT,version:1,templates:boardTemplates},null,2),name='보드판_서식_'+today().replaceAll('.','-')+'.json';
 const blob=new Blob([raw],{type:'application/json'});
 try{const file=new File([blob],name,{type:'application/json'});if(navigator.share&&navigator.canShare?.({files:[file]})){navigator.share({files:[file],title:name}).catch(e=>{if(e.name!=='AbortError')downloadTemplateBackup(blob,name)});return}}catch{}
 downloadTemplateBackup(blob,name);
}
async function importTemplates(input){
 const file=input.files?.[0];input.value='';if(!file)return;
 if(file.size>5*1024*1024){templateMessage('5MB 이하의 서식 백업 파일만 불러올 수 있습니다.',true);return}
 try{
  const raw=JSON.parse(await file.text());if(raw?.format!==TEMPLATE_FORMAT||raw.version!==1||!Array.isArray(raw.templates))throw Error('invalid backup');
  const incoming=raw.templates.map(normalizeTemplate);if(incoming.some(t=>!t))throw Error('invalid template');
  if(!incoming.length){templateMessage('백업 파일에 저장된 서식이 없습니다.',true);return}
  const next=[...boardTemplates];let preferred='';
  for(const t of incoming){const imported={...t,id:templateId(),name:uniqueTemplateName(t.name,next),updatedAt:Date.now()};next.push(imported);preferred=imported.id}
  if(persistTemplates(next,preferred))templateMessage(incoming.length+'개 서식을 불러왔습니다. 같은 이름은 번호를 붙여 보존했습니다.');
 }catch{templateMessage('올바른 보드판 서식 JSON 백업 파일을 선택하세요.',true)}
}
function makeShare(){const data={code:$('roomCode').value.trim(),f1:$('f1').value.trim(),f2:$('f2').value.trim()};const bytes=new TextEncoder().encode(JSON.stringify(data));return 'BOARD_SHARE:'+btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(''))}
async function copyCode(){const text=makeShare();$('shareText').value=text;try{await navigator.clipboard.writeText(text);toast('공유 코드가 복사되었습니다.')}catch{$('shareText').focus();$('shareText').select();toast('공유 코드를 길게 눌러 복사하세요.')}}
async function pasteCode(){let text=$('shareText').value.trim();if(!text){try{text=await navigator.clipboard.readText()}catch{}}if(!text){$('shareText').focus();toast('공유 코드를 입력란에 붙여넣으세요.');return}try{const prefix='BOARD_SHARE:';if(!text.startsWith(prefix))throw Error();const json=new TextDecoder().decode(Uint8Array.from(atob(text.slice(prefix.length)),c=>c.charCodeAt(0)));const data=JSON.parse(json);for(const key of ['f1','f2'])if(typeof data[key]==='string'){$(key).value=data[key];remember(key)}if(typeof data.code==='string')$('roomCode').value=data.code;changed();toast('현장 정보가 적용되었습니다.')}catch{toast('공유 코드의 형식이 올바르지 않습니다.')}}
// Release metadata is independent of camera, photo, and template storage.
const UPDATE_ATTEMPT_KEY='fieldBoardUpdateAttemptV1';
const PATCH_NOTES_SEEN_KEY='fieldBoardPatchNotesSeenV1';
// Add a new entry here whenever APP_VERSION is incremented. Old releases
// are intentionally retained, including the early PWA/GitHub revisions.
const PATCH_NOTES=[
 {version:9,title:'업데이트 내역',changes:['버전별 패치노트 팝업 추가','새 버전 적용 후 최초 실행 시 변경 내역 1회 표시']},
 {version:8,title:'보드판 기본 위치 변경',changes:['앱 재실행 및 새 촬영 시 좌측 하단 기본 배치','직접 이동 및 기존 사진·서식의 위치 유지']},
 {version:7,title:'촬영 규격 및 보드판 편집',changes:['가로 2048×1536 / 세로 1536×2048(4:3) 저장 규격','배전·관로형, 표시 항목 선택, 관경 여러 줄 입력','사진함에서 보드판 재편집']},
 {version:6,title:'실시간 미리보기',changes:['보드 설정에서 입력 즉시 미리보기 반영','버전 표시를 v1.06 형식으로 변경']},
 {version:5,title:'자동 업데이트',changes:['홈 화면 앱에서 새 버전 감지 및 적용','촬영·편집 중 갱신 방지 및 캐시 개선']},
 {version:4,title:'보드판 서식 저장',changes:['현장별 서식 저장·불러오기','서식 백업 및 복원']},
 {version:3,title:'가로 촬영 지원',changes:['카메라 가로·세로 촬영 및 방향 전환 지원']},
 {version:2,title:'GitHub Pages 배포',changes:['HTTPS 주소로 Safari 접속 및 홈 화면 설치 지원']},
 {version:1,title:'현장 보드판 최초 제작',changes:['측량정보 입력, 사진 촬영·합성, 저장·공유 기본 기능']}
];
let patchShownThisPage=false;
function renderPatchNotes(){
 const history=$('patchHistory');history.replaceChildren();
 $('patchCurrentVersion').textContent=releaseLabel(APP_VERSION);
 for(const note of PATCH_NOTES){
  if(note.version>APP_VERSION)continue;
  const entry=document.createElement('section');entry.className='patch-entry';
  if(note.version===APP_VERSION)entry.classList.add('current');
  const heading=document.createElement('div');heading.className='patch-entry-heading';
  const label=document.createElement('h3');label.textContent=releaseLabel(note.version);
  const title=document.createElement('strong');title.textContent=note.title;heading.append(label,title);
  const list=document.createElement('ul');
  for(const change of note.changes){const item=document.createElement('li');item.textContent=change;list.append(item)}
  entry.append(heading,list);history.append(entry);
 }
}
function seenPatchVersion(){
 const persisted=Number(readLocal(PATCH_NOTES_SEEN_KEY,0))||0;
 // Fall back to the session if localStorage is unavailable.
 let session=0;try{session=Number(sessionStorage.getItem(PATCH_NOTES_SEEN_KEY))||0}catch{}
 return Math.max(persisted,session);
}
function showPatchNotes(automatic=false){
 const dialog=$('patchDialog');
 if(dialog.open)return true;
 if(automatic&&(patchShownThisPage||seenPatchVersion()>=APP_VERSION))return false;
 if(document.querySelector('dialog[open]'))return false;
 renderPatchNotes();$('patchDialogTitle').textContent=automatic?releaseLabel(APP_VERSION)+' 업데이트 안내':'업데이트';
 try{dialog.showModal()}catch{return false}
 $('patchHistoryScroll').scrollTop=0;
 // Record only a successfully displayed dialog, not merely a version check.
 patchShownThisPage=true;
 if(!putLocal(PATCH_NOTES_SEEN_KEY,Math.max(APP_VERSION,seenPatchVersion()))){
  try{sessionStorage.setItem(PATCH_NOTES_SEEN_KEY,String(Math.max(APP_VERSION,seenPatchVersion())))}catch{}
 }
 return true;
}
function setReleaseStatus(message,kind='neutral'){
 const status=$('patchReleaseStatus');status.textContent=message;status.dataset.kind=kind;
}
function initializePatchNotes(){
 const dialog=$('patchDialog');
 $('closePatchNotes').onclick=()=>dialog.close();
 $('patchRecheckBtn').onclick=()=>checkRelease(true,true);
 $('patchApplyBtn').onclick=()=>{dialog.close();applyReadyRelease(true)};
 dialog.addEventListener('close',()=>scheduleReleaseReload());
 $('updateBtn').onclick=()=>{if(showPatchNotes(false))checkRelease(true,true)};
 showPatchNotes(true);
}

const RELEASE_ROOT=new URL('./',location.href);
let updateRegistration=null,checkingRelease=false,lastReleaseCheck=0,readyRelease=null,
 updateTimer=null,applyingRelease=false,lastInteraction=0,updateOperations=0,pickerBusyUntil=0;
function releaseUrl(path,version){
 const url=new URL(path,RELEASE_ROOT);
 url.searchParams.set('boardUpdate',String(version));
 url.searchParams.set('boardTs',String(Date.now()));
 return url;
}
function isNewRelease(value){return Number.isSafeInteger(value)&&value>APP_VERSION}
function matchesRelease(html,version){
 const stamp=String(version);
 return html.includes('name="board-version" content="'+stamp+'"')&&
 html.includes('app.js?v='+stamp+'"')&&html.includes('style.css?v='+stamp+'"');
}
async function uncachedFetch(url){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
 try{const response=await fetch(url,{cache:'no-store',credentials:'same-origin',signal:controller.signal});if(!response.ok)throw Error('HTTP '+response.status);return response}
 finally{clearTimeout(timer)}
}
function updateBanner(){
 $('versionLabel').textContent=releaseLabel(APP_VERSION);$('updateBtn').classList.toggle('ready',!!readyRelease);
 $('updateBanner').hidden=!readyRelease;
 $('patchApplyBtn').hidden=!readyRelease;
 if(!readyRelease)return;
 $('updateTitle').textContent='새 버전 '+releaseLabel(readyRelease.version)+' 준비됨';
 $('updateMessage').textContent=canApplyRelease(true)?'안전한 시점에 자동으로 적용됩니다.':'촬영·편집을 마친 후 적용됩니다.';
}
function canApplyRelease(manual=false){
 if(document.hidden||stream||opening||loadedImg||photoId||drag||updateOperations>0||Date.now()<pickerBusyUntil||document.querySelector('dialog[open]'))return false;
 const focused=document.activeElement;
 if(focused&&(focused.isContentEditable||['INPUT','TEXTAREA','SELECT'].includes(focused.tagName)))return false;
 return manual||Date.now()-lastInteraction>3500;
}
function recentReloadAttempt(version){
 const a=readLocal(UPDATE_ATTEMPT_KEY,{});
 return a.version===version&&Date.now()-Number(a.at)<120000;
}
function scheduleReleaseReload(){
 if(!readyRelease||applyingRelease||updateTimer)return;
 updateTimer=setTimeout(()=>{updateTimer=null;applyReadyRelease(false)},1100);
}
async function withUpdateBusy(fn){
 updateOperations++;
 try{return await fn()}finally{updateOperations--;scheduleReleaseReload()}
}
async function applyReadyRelease(manual=false){
 if(!readyRelease||applyingRelease)return;
 if(!canApplyRelease(manual)){
  updateBanner();
  if(manual)toast('촬영·편집을 마치고 사진을 저장한 뒤 새 사진을 눌러 주세요.');
  return;
 }
 if(!manual&&recentReloadAttempt(readyRelease.version)){
  $('updateMessage').textContent='서버 반영을 기다리고 있습니다. 잠시 후 적용을 눌러 주세요.';
  return;
 }
 applyingRelease=true;
 try{
  // Wait for previously queued photo writes without deleting or rewriting any
  // IndexedDB databases; a current photo is never interrupted by auto refresh.
  await commitQueue.catch(()=>{});
  if(!canApplyRelease(manual)){applyingRelease=false;return}
  if(!persistConfig()){
   applyingRelease=false;
   $('updateMessage').textContent='현재 보드판 정보를 저장할 수 없어 자동 갱신을 보류했습니다.';
   if(manual)toast('보드판 정보를 먼저 확인해 주세요. 자동 저장이 불가능합니다.');
   return;
  }
  const next=readyRelease;
  if(!putLocal(UPDATE_ATTEMPT_KEY,{version:next.version,at:Date.now()})){applyingRelease=false;return}
  $('updateMessage').textContent='업데이트를 적용하고 있습니다.';
  // This is same-origin and inside the existing PWA's scope; it does not
  // install another icon or clear the application's database.
  location.replace(next.url);
 }catch{applyingRelease=false;toast('새 버전으로 이동하지 못했습니다. 다시 확인해 주세요.')}
}
async function checkRelease(force=false,manual=false){
 if(checkingRelease||document.hidden)return;
 const now=Date.now();if(!force&&now-lastReleaseCheck<15000)return;
 lastReleaseCheck=now;checkingRelease=true;
 setReleaseStatus('최신 버전을 확인하고 있습니다.');$('patchRecheckBtn').disabled=true;
 try{
  const marker=await uncachedFetch(releaseUrl('version.json',APP_VERSION));
  const data=await marker.json(),latest=data.version;
  if(!Number.isSafeInteger(latest)||latest<1)throw Error('Invalid release metadata');
  if(latest===APP_VERSION){
   readyRelease=null;updateBanner();
   setReleaseStatus('현재 최신 버전 '+releaseLabel(APP_VERSION)+'입니다.','current');
   return;
  }
  if(latest<APP_VERSION){readyRelease=null;updateBanner();setReleaseStatus('서버의 배포 반영을 기다리고 있습니다.');return}
  if(!readyRelease||readyRelease.version!==latest){
   readyRelease=null;updateBanner();
   // Validate the new HTML itself. GitHub's version marker may reach the CDN
   // before its index or scripts, so never reload based on a marker alone.
   const target=releaseUrl('index.html',latest);
   const verification=await uncachedFetch(target);
   const html=await verification.text();
   if(!matchesRelease(html,latest)){
    setReleaseStatus('새 버전 '+releaseLabel(latest)+' 배포 중입니다. 잠시 후 다시 확인해 주세요.');
    return;
   }
   const scriptUrl=releaseUrl('app.js',latest);scriptUrl.searchParams.set('v',String(latest));
   const script=(await uncachedFetch(scriptUrl));const js=await script.text();
   if(!js.includes('const APP_VERSION='+latest+';')){
    setReleaseStatus('새 버전 '+releaseLabel(latest)+' 파일 반영 중입니다. 잠시 후 확인해 주세요.');
    return;
   }
   readyRelease={version:latest,url:target.href};
   updateRegistration?.update().catch(()=>{});
  }
  updateBanner();
  setReleaseStatus('새 버전 '+releaseLabel(readyRelease.version)+'을 적용할 수 있습니다.','ready');
  scheduleReleaseReload();
 }catch{
  // Offline use remains possible. A failed online check never clears data.
  setReleaseStatus('업데이트 여부를 확인할 수 없습니다. 인터넷 연결이나 GitHub 배포 상태를 확인해 주세요.','error');
 }finally{checkingRelease=false;$('patchRecheckBtn').disabled=false}
}
function initializeUpdater(){
 $('versionLabel').textContent=releaseLabel(APP_VERSION);
 initializePatchNotes();
 $('applyUpdateBtn').onclick=()=>applyReadyRelease(true);
 // Track active interaction and native file selection in addition to the
 // camera/dialog states, so a background refresh cannot interrupt field work.
 for(const eventName of ['pointerdown','keydown','input'])document.addEventListener(eventName,event=>{lastInteraction=Date.now();if(eventName==='pointerdown')pickerBusyUntil=0},{passive:true});
 for(const id of ['nativeCamera','albumInput','templateImportInput']){
  const input=$(id);
  input.addEventListener('click',()=>{pickerBusyUntil=Date.now()+120000});
  for(const eventName of ['change','cancel'])input.addEventListener(eventName,()=>{pickerBusyUntil=0});
 }
 if('serviceWorker' in navigator&&location.protocol==='https:'){
  navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(reg=>{
   updateRegistration=reg;reg.update().catch(()=>{});
  }).catch(()=>{});
  navigator.serviceWorker.addEventListener('controllerchange',()=>checkRelease(true,false));
 }
 window.addEventListener('pageshow',()=>checkRelease(false,false));
 window.addEventListener('focus',()=>{checkRelease(false,false);scheduleReleaseReload()});
 window.addEventListener('online',()=>checkRelease(true,false));
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){pickerBusyUntil=0;checkRelease(false,false);scheduleReleaseReload()}});
 // Installed iOS web apps are suspended in the background. Re-check on
 // reopening, and periodically only while the app is visible.
 setInterval(()=>{if(!document.hidden)checkRelease(false,false)},60000);
 setInterval(()=>{if(readyRelease&&!document.hidden){updateBanner();scheduleReleaseReload()}},5000);
 // Strip only parameters generated by our own successful update.
 try{const here=new URL(location.href);if(Number(here.searchParams.get('boardUpdate'))===APP_VERSION){here.searchParams.delete('boardUpdate');here.searchParams.delete('boardTs');history.replaceState(null,'',here.href)}}catch{}
 checkRelease(true,false);
}
$('f3').value=today();const conf=readLocal('fieldBoardConfigV1',{});for(const id of fields)if(typeof conf.fields?.[id]==='string')$(id).value=conf.fields[id];boardFormat=normalizeBoardFormat(conf.format);if(conf.roomCode)$('roomCode').value=conf.roomCode;/* Use the default anchor on launch, even if the last session saved a custom position. */resetBoardPosition();if(conf.scale)$('boardScale').value=conf.scale;if(['auto','landscape','portrait'].includes(conf.cameraDirection))cameraDirection=conf.cameraDirection;
const savedHist=readLocal('fieldBoardHistoryV1',{});for(const id of historyFields){histories[id]=[...new Set([...(Array.isArray(savedHist[id])?savedHist[id]:[]),...(presets[id]||[])])].slice(0,30);remember(id);renderSelect(id);$('sel-'+id).addEventListener('change',e=>{if(e.target.value){$(id).value=e.target.value;remember(id);changed()}e.target.value=''})}
for(const id of fields){$(id).addEventListener('input',changed);$(id).addEventListener('change',()=>remember(id))}
$('boardLayout').addEventListener('change',e=>{boardFormat=normalizeBoardFormat({layout:e.target.value});changed()});
for(const el of document.querySelectorAll('[data-board-field]'))el.addEventListener('change',()=>{
 boardFormat=normalizeBoardFormat({layout:boardFormat.layout,hidden:Array.from(document.querySelectorAll('[data-board-field]')).filter(x=>!x.checked).map(x=>x.dataset.boardField)});
 changed();
});
$('roomCode').addEventListener('input',persistConfig);
for(const b of document.querySelectorAll('[data-pos]'))b.onclick=()=>{position=b.dataset.pos;draw();changed()};
for(const b of document.querySelectorAll('[data-move]'))b.onclick=()=>{const [x,y]=b.dataset.move.split(',').map(Number);position='CUSTOM';rel={x:Math.max(0,Math.min(1,rel.x+x*.02)),y:Math.max(0,Math.min(1,rel.y+y*.02))};draw();changed()};
$('boardScale').addEventListener('input',changed);$('incBtn').onclick=$('pointNext').onclick=increment;$('todayBtn').onclick=()=>{$('f3').value=today();remember('f3');changed()};
for(const b of document.querySelectorAll('[data-orientation]'))b.onclick=()=>{cameraDirection=b.dataset.orientation;persistConfig();updateOrientationUI(stream?currentCameraGeometry():null);if(stream)draw()};
$('rotateCamera').onclick=()=>{if(!stream)return;cameraRotation=(cameraRotation+90)%360;updateOrientationUI(currentCameraGeometry());draw()};
const orientationMedia=matchMedia('(orientation: landscape)');
const onOrientationChange=()=>{if(stream&&video.readyState>=2)draw();else updateOrientationUI(null)};
orientationMedia.addEventListener?.('change',onOrientationChange);
window.addEventListener('orientationchange',onOrientationChange);
window.addEventListener('resize',onOrientationChange);
$('startCamera').onclick=startCamera;$('stopCamera').onclick=()=>{stopCamera({redraw:false});if(!loadedImg)resetBoardPosition();updateMode();draw()};$('captureBtn').onclick=()=>withUpdateBusy(capture);$('switchCamera').onclick=()=>{facing=facing==='environment'?'user':'environment';stopCamera({redraw:false});startCamera()};
$('albumBtn').onclick=()=>$('albumInput').click();$('nativeBtn').onclick=()=>$('nativeCamera').click();$('albumInput').onchange=e=>withUpdateBusy(()=>importFile(e.target));$('nativeCamera').onchange=e=>withUpdateBusy(()=>importFile(e.target));
$('saveBtn').onclick=saveFinal;$('newPhotoBtn').onclick=newPhoto;$('editBoardBtn').onclick=()=>{if(loadedImg)showTab('form')};$('exitEdit').onclick=()=>withUpdateBusy(async()=>{await commitPhoto();showTab('camera');toast('수정한 보드판을 확인하고 사진을 저장하세요.')});$('copyCode').onclick=copyCode;$('pasteCode').onclick=pasteCode;$('photoSearch').oninput=renderRecords;$('clearSearch').onclick=()=>{$('photoSearch').value='';renderRecords()};
for(const btn of document.querySelectorAll('.bottom-nav button'))btn.onclick=()=>showTab(btn.dataset.tab);
$('openTemplatesCamera').onclick=$('openTemplatesForm').onclick=openTemplates;
$('closeTemplates').onclick=()=>$('templateDialog').close();
$('templateName').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();saveTemplate()}});
$('saveTemplate').onclick=saveTemplate;$('templateSelect').onchange=selectedTemplateDetails;
$('applyTemplate').onclick=applyTemplate;$('updateTemplate').onclick=updateTemplate;$('deleteTemplate').onclick=deleteTemplate;
$('exportTemplates').onclick=exportTemplates;$('importTemplates').onclick=()=>$('templateImportInput').click();
$('templateImportInput').onchange=e=>withUpdateBusy(()=>importTemplates(e.target));
loadTemplateStorage();renderTemplates();
$('installBtn').onclick=()=>$('installDialog').showModal();$('closeInstall').onclick=()=>$('installDialog').close();$('closeImage').onclick=()=>$('imageDialog').close();$('imageDialog').addEventListener('close',()=>{if(exportURL){URL.revokeObjectURL(exportURL);exportURL=''}});
window.addEventListener('pagehide',()=>{commitPhoto();stopCamera({redraw:false})});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'){commitPhoto();if(stream||opening)stopCamera()}});
updateMode();draw();renderRecords();
initializeFormPreviewSize();
initializeUpdater();
