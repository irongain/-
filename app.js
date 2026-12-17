'use strict';
const $=id=>document.getElementById(id);
const fields=['f1','f2','f3','f4','f5','f6','f7','f8','f9'], historyFields=['f1','f2','f3','f4','f6','f7'];
const presets={f4:['제수변','소화전','공기변','이토변','관로'],f6:['주철(소프트)','DCIP','PE','STS','PVC'],f7:['50','80','100','150','200','300']};
const canvas=$('boardCanvas'),ctx=canvas.getContext('2d'),video=$('cameraVideo');
let loadedImg=null,originalData='',photoId=null,photoCreated=0,stream=null,facing='environment',opening=false,cameraEpoch=0,frame=0,position='TL',rel={x:.025,y:.025},box={x:0,y:0,w:0,h:0},drag=null,toastTimer,saveTimer,recordsEpoch=0,loadingEpoch=0,dbPromise,exportURL='';
let histories={},cameraDirection='auto',cameraRotation=0,lastFrameLabel='';
const readLocal=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key)||'null')??fallback}catch{return fallback}};
function putLocal(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true}catch{return false}}
function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,3600)}
function today(){const t=new Date();return [t.getFullYear(),String(t.getMonth()+1).padStart(2,'0'),String(t.getDate()).padStart(2,'0')].join('.')}
const formValues=()=>Object.fromEntries(fields.map(id=>[id,$(id).value]));
function currentState(){return {fields:formValues(),position,rel:{...rel},scale:Number($('boardScale').value)}}
function updateButtons(){for(const b of document.querySelectorAll('[data-pos]'))b.classList.toggle('active',b.dataset.pos===position);$('scaleLabel').textContent=$('boardScale').value+'%';$('pointDisplay').textContent=$('f5').value||'미입력'}
// Screen orientation controls the JPEG geometry, not just the appearance of the preview.
function screenDirection(){return matchMedia('(orientation: landscape)').matches?'landscape':'portrait'}
function desiredCameraDirection(){return cameraDirection==='auto'?screenDirection():cameraDirection}
function useMobileTabs(){return matchMedia('(max-width:760px), (orientation:landscape) and (max-width:1100px) and (max-height:650px)').matches}
function cameraGeometry(sw,sh,direction,rotation=0,max=2048){
 if(!sw||!sh)return null;
 const angle=((rotation%360)+360)%360;
 const swap=angle===90||angle===270,ow=swap?sh:sw,oh=swap?sw:sh;
 let cw=ow,ch=oh;
 // Keep the full native frame when it already matches. A camera that stays portrait
 // in landscape mode is center-cropped to a genuine landscape image, not stretched.
 if(direction==='landscape'&&ow<=oh)ch=Math.min(oh,ow*3/4);
 else if(direction==='portrait'&&oh<=ow)cw=Math.min(ow,oh*3/4);
 const limit=Math.min(1,max/Math.max(cw,ch));
 const w=Math.max(1,Math.round(cw*limit)),h=Math.max(1,Math.round(ch*limit));
 return {sw,sh,w,h,angle,scale:Math.max(w/cw,h/ch),cropped:cw<ow||ch<oh};
}
function currentCameraGeometry(){return cameraGeometry(video.videoWidth,video.videoHeight,desiredCameraDirection(),cameraRotation)}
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
 if(g){label=(g.w>g.h?'가로':'세로')+' · '+g.w+' × '+g.h+' px'+(g.cropped?' (중앙 영역 촬영)':'')}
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
}
function remember(id){if(!historyFields.includes(id))return;const v=$(id).value.trim();if(!v)return;histories[id]=[v,...(histories[id]||[]).filter(x=>x!==v)].slice(0,30);renderSelect(id);putLocal('fieldBoardHistoryV1',histories)}
function renderSelect(id){const el=$('sel-'+id),label=id==='f1'||id==='f2'?'이전 기록':id==='f3'?'최근':'목록';el.replaceChildren(new Option(label,''));for(const value of histories[id]||[])el.add(new Option(value,value));}
function persistConfig(){const ok=putLocal('fieldBoardConfigV1',{...currentState(),roomCode:$('roomCode').value,cameraDirection});$('formStatus').textContent=ok?'자동 저장':'저장 불가';}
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
  const next=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:facing},width:{ideal:1920},height:{ideal:1080}},audio:false});
  if(request!==cameraEpoch){next.getTracks().forEach(t=>t.stop());return}
  await commitPhoto();if(request!==cameraEpoch){next.getTracks().forEach(t=>t.stop());return}
  stream=next;video.hidden=false;video.srcObject=next;await video.play();if(request!==cameraEpoch)return;
  loadedImg=null;originalData='';photoId=null;thumb='';loadingEpoch++;updateMode();renderRecords();animate();
 }catch(e){if(request!==cameraEpoch)return;stopCamera();toast('카메라를 열 수 없습니다. Safari 설정의 카메라 권한을 확인하거나 기본 카메라를 이용하세요.')}
 finally{if(request===cameraEpoch){opening=false;$('startCamera').disabled=false}}
}
function animate(){if(!stream)return;if(video.readyState>=2&&video.videoWidth&&video.videoHeight)draw();frame=requestAnimationFrame(animate)}
async function importFile(input){const file=input.files?.[0];input.value='';if(!file)return;const epoch=++loadingEpoch;await commitPhoto();if(epoch!==loadingEpoch)return;stopCamera();try{const url=URL.createObjectURL(file);let img;try{img=await decode(url)}finally{URL.revokeObjectURL(url)}if(epoch!==loadingEpoch)return;await acceptPhoto(snapshot(img),epoch)}catch{toast('사진을 불러오지 못했습니다. JPG 또는 PNG를 선택하거나 기본 카메라로 다시 촬영하세요.')}}
async function acceptPhoto(data,epoch=++loadingEpoch){const image=await decode(data);if(epoch!==loadingEpoch)return;loadedImg=image;originalData=data;thumb=snapshot(image,340,.7);photoCreated=Date.now();photoId=globalThis.crypto?.randomUUID?.()||('photo-'+photoCreated+'-'+Math.random().toString(36).slice(2));historyFields.forEach(remember);updateMode();draw();await commitPhoto()}
async function capture(){if(!stream||video.readyState<2){toast('카메라가 준비될 때까지 기다려 주세요.');return}try{const data=cameraSnapshot();stopCamera({redraw:false});await acceptPhoto(data);toast('촬영했습니다. 사진 저장 / 공유를 눌러 보관하세요.')}catch{toast('촬영에 실패했습니다. 다시 시도하세요.')}}
function newPhoto(){commitPhoto();loadingEpoch++;stopCamera({redraw:false});loadedImg=null;originalData='';thumb='';photoId=null;updateMode();draw();renderRecords()}
async function restoreRecord(id){let epoch=++loadingEpoch;await commitPhoto();if(epoch!==loadingEpoch)return;stopCamera({redraw:false});try{const rec=(await allRecords()).find(r=>r.id===id);if(!rec||epoch!==loadingEpoch)return;const img=await decode(rec.originalData);if(epoch!==loadingEpoch)return;for(const key of fields)if(rec.fields[key]!==undefined)$(key).value=rec.fields[key];position=rec.position||'TL';rel=rec.rel||{x:.025,y:.025};$('boardScale').value=rec.scale||44;photoId=rec.id;photoCreated=rec.createdAt;originalData=rec.originalData;thumb=rec.thumb;loadedImg=img;persistConfig();updateMode();draw();renderRecords();showTab('camera');window.scrollTo({top:0,behavior:'smooth'})}catch{toast('사진 기록을 불러오지 못했습니다.')}}
async function renderRecords(){
 const epoch=++recordsEpoch;let records;try{records=await allRecords()}catch{$('storage-note')?.remove();if(epoch===recordsEpoch)$('emptyRecords').querySelector('strong').textContent='사진함에 접근할 수 없습니다.';return}if(epoch!==recordsEpoch)return;
 $('photoCount').textContent=records.length;const kw=$('photoSearch').value.trim().toLowerCase();const list=records.filter(r=>!kw||Object.values(r.fields).join(' ').toLowerCase().includes(kw));$('recordsGrid').replaceChildren();$('emptyRecords').hidden=list.length>0;$('emptyRecords').querySelector('strong').textContent=records.length?'검색 결과가 없습니다.':'아직 기록된 사진이 없습니다.';
 for(const rec of list){const f=rec.fields;const item=document.createElement('article');item.className='record'+(rec.id===photoId?' selected':'');const btn=document.createElement('button');btn.className='record-open';btn.type='button';btn.onclick=()=>restoreRecord(rec.id);const img=document.createElement('img');img.src=rec.thumb||rec.originalData;img.alt=(f.f5||'측점 미입력')+' 현장 사진';img.loading='lazy';const info=document.createElement('div');info.className='record-text';const point=document.createElement('strong');point.textContent=f.f5||'측점 미입력';const spec=document.createElement('span');spec.textContent=[f.f4,f.f6,f.f7?'D'+f.f7:''].filter(Boolean).join(' · ');const date=document.createElement('span');date.textContent=[f.f3,f.f2].filter(Boolean).join(' · ');info.append(point,spec,date);btn.append(img,info);const del=document.createElement('button');del.className='delete-record';del.textContent='×';del.setAttribute('aria-label',point.textContent+' 사진 삭제');del.onclick=async()=>{if(!confirm('이 사진 기록을 삭제할까요? 별도로 저장한 JPG는 삭제되지 않습니다.'))return;try{await commitPhoto();if(rec.id===photoId){photoId=null;clearTimeout(saveTimer);updateMode()}await removeRecord(rec.id);renderRecords();toast('사진함에서 삭제했습니다.')}catch{toast('삭제하지 못했습니다.')}};item.append(btn,del);$('recordsGrid').append(item)}
}
function fitText(value,x,y,maxW,maxFont){const text=String(value??'');if(!text)return;let size=maxFont;ctx.font='bold '+size+'px "Apple SD Gothic Neo","Malgun Gothic",sans-serif';const width=ctx.measureText(text).width;if(width>maxW){size=Math.max(5,size*maxW/width);ctx.font='bold '+size+'px "Apple SD Gothic Neo","Malgun Gothic",sans-serif'}ctx.fillText(text,x,y,maxW)}
function wrapTitle(str,width,font){ctx.font='bold '+font+'px "Apple SD Gothic Neo","Malgun Gothic",sans-serif';if(ctx.measureText(str).width<=width||str.length<2)return[str];let split=Math.ceil(str.length/2),sp=str.lastIndexOf(' ',split+3);if(sp>3&&sp<str.length-3)split=sp;return[str.slice(0,split).trim(),str.slice(split).trim()]}
function draw(){
 const g=stream&&video.readyState>=2?currentCameraGeometry():null;
 const source=g?video:loadedImg;
 if(stream&&!g)return;
 let w=g?g.w:source?(source.naturalWidth||source.width):800,h=g?g.h:source?(source.naturalHeight||source.height):540;
 const limit=Math.min(1,2048/Math.max(w,h));w=Math.max(1,Math.round(w*limit));h=Math.max(1,Math.round(h*limit));
 if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
 if(g){paintCameraFrame(ctx,video,g);const label=(g.w>g.h?'가로':'세로')+' · '+g.w+' × '+g.h+' px'+(g.cropped?' (중앙 영역 촬영)':'');if(label!==lastFrameLabel){$('frameInfo').textContent=label;lastFrameLabel=label}}
 else if(source)ctx.drawImage(source,0,0,w,h);else{ctx.fillStyle='#30483b';ctx.fillRect(0,0,w,h);ctx.strokeStyle='#536b5d';ctx.lineWidth=1;for(let i=0;i<=w;i+=40){ctx.beginPath();ctx.moveTo(i,0);ctx.lineTo(i,h);ctx.stroke()}for(let i=0;i<=h;i+=40){ctx.beginPath();ctx.moveTo(0,i);ctx.lineTo(w,i);ctx.stroke()}}
 const bw=Math.min(w*Number($('boardScale').value)/100,h*.96/(.095*7.65)),row=bw*.095,first=row*1.65,bh=first+6*row;
 let bx=rel.x*w,by=rel.y*h;
 if(position!=='CUSTOM'){bx=position.endsWith('R')?w-bw-w*.025:w*.025;by=position.startsWith('B')?h-bh-h*.025:h*.025}
 bx=Math.max(0,Math.min(w-bw,bx));by=Math.max(0,Math.min(h-bh,by));box={x:bx,y:by,w:bw,h:bh};rel={x:bx/w,y:by/h};
 ctx.fillStyle='#fff';ctx.fillRect(bx,by,bw,bh);ctx.strokeStyle='#000';ctx.lineWidth=Math.max(1,bw*.0034);ctx.strokeRect(bx,by,bw,bh);
 const c1=bw*.25,c3=bw*.62,c4=bw*.78;ctx.beginPath();for(let n=0;n<6;n++){const y=by+first+row*n;ctx.moveTo(bx,y);ctx.lineTo(bx+bw,y)}ctx.moveTo(bx+c1,by);ctx.lineTo(bx+c1,by+bh);for(const c of[c3,c4]){ctx.moveTo(bx+c,by+first+row*4);ctx.lineTo(bx+c,by+bh)}ctx.stroke();
 ctx.fillStyle='#111';ctx.textAlign='left';ctx.textBaseline='middle';const font=row*.55,pad=bw*.018,ft=(s,x,y,width)=>fitText(s,bx+x+pad,by+y,width-2*pad,font),v=formValues();
 ft('공사명',0,first/2,c1);const lines=wrapTitle(v.f1,bw-c1-2*pad,font);lines.forEach((line,i)=>ft(line,c1,first*(i+.5)/lines.length,bw-c1));
 [['공사구간',v.f2],['일 자',v.f3],['시설물명',v.f4],['측점번호',v.f5]].forEach(([label,val],i)=>{const y=first+row*(i+.5);ft(label,0,y,c1);ft(val,c1,y,bw-c1)});
 [['관종',v.f6,'관경',v.f7],['이격거리',v.f8,'심도',v.f9]].forEach(([a,b,c,d],i)=>{const y=first+row*(i+4.5);ft(a,0,y,c1);ft(b,c1,y,c3-c1);ft(c,c3,y,c4-c3);ft(d,c4,y,bw-c4)})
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
function showTab(tab){document.querySelector('.app').dataset.tab=tab;for(const b of document.querySelectorAll('[data-tab]')){const selected=b.dataset.tab===tab;b.classList.toggle('selected',selected);if(selected)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')}if(tab==='records')renderRecords();if(tab!=='camera'&&useMobileTabs()&&(stream||opening))stopCamera();window.scrollTo({top:0,behavior:'instant'})}
function makeShare(){const data={code:$('roomCode').value.trim(),f1:$('f1').value.trim(),f2:$('f2').value.trim()};const bytes=new TextEncoder().encode(JSON.stringify(data));return 'BOARD_SHARE:'+btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(''))}
async function copyCode(){const text=makeShare();$('shareText').value=text;try{await navigator.clipboard.writeText(text);toast('공유 코드가 복사되었습니다.')}catch{$('shareText').focus();$('shareText').select();toast('공유 코드를 길게 눌러 복사하세요.')}}
async function pasteCode(){let text=$('shareText').value.trim();if(!text){try{text=await navigator.clipboard.readText()}catch{}}if(!text){$('shareText').focus();toast('공유 코드를 입력란에 붙여넣으세요.');return}try{const prefix='BOARD_SHARE:';if(!text.startsWith(prefix))throw Error();const json=new TextDecoder().decode(Uint8Array.from(atob(text.slice(prefix.length)),c=>c.charCodeAt(0)));const data=JSON.parse(json);for(const key of ['f1','f2'])if(typeof data[key]==='string'){$(key).value=data[key];remember(key)}if(typeof data.code==='string')$('roomCode').value=data.code;changed();toast('현장 정보가 적용되었습니다.')}catch{toast('공유 코드의 형식이 올바르지 않습니다.')}}
$('f3').value=today();const conf=readLocal('fieldBoardConfigV1',{});for(const id of fields)if(typeof conf.fields?.[id]==='string')$(id).value=conf.fields[id];if(conf.roomCode)$('roomCode').value=conf.roomCode;if(conf.position)position=conf.position;if(conf.rel)rel=conf.rel;if(conf.scale)$('boardScale').value=conf.scale;if(['auto','landscape','portrait'].includes(conf.cameraDirection))cameraDirection=conf.cameraDirection;
const savedHist=readLocal('fieldBoardHistoryV1',{});for(const id of historyFields){histories[id]=[...new Set([...(Array.isArray(savedHist[id])?savedHist[id]:[]),...(presets[id]||[])])].slice(0,30);remember(id);renderSelect(id);$('sel-'+id).addEventListener('change',e=>{if(e.target.value){$(id).value=e.target.value;remember(id);changed()}e.target.value=''})}
for(const id of fields){$(id).addEventListener('input',changed);$(id).addEventListener('change',()=>remember(id))}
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
$('startCamera').onclick=startCamera;$('stopCamera').onclick=()=>stopCamera();$('captureBtn').onclick=capture;$('switchCamera').onclick=()=>{facing=facing==='environment'?'user':'environment';stopCamera({redraw:false});startCamera()};
$('albumBtn').onclick=()=>$('albumInput').click();$('nativeBtn').onclick=()=>$('nativeCamera').click();$('albumInput').onchange=e=>importFile(e.target);$('nativeCamera').onchange=e=>importFile(e.target);
$('saveBtn').onclick=saveFinal;$('newPhotoBtn').onclick=newPhoto;$('exitEdit').onclick=newPhoto;$('copyCode').onclick=copyCode;$('pasteCode').onclick=pasteCode;$('photoSearch').oninput=renderRecords;$('clearSearch').onclick=()=>{$('photoSearch').value='';renderRecords()};
for(const btn of document.querySelectorAll('.bottom-nav button'))btn.onclick=()=>showTab(btn.dataset.tab);
$('installBtn').onclick=()=>$('installDialog').showModal();$('closeInstall').onclick=()=>$('installDialog').close();$('closeImage').onclick=()=>$('imageDialog').close();$('imageDialog').addEventListener('close',()=>{if(exportURL){URL.revokeObjectURL(exportURL);exportURL=''}});
window.addEventListener('pagehide',()=>{commitPhoto();stopCamera({redraw:false})});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'){commitPhoto();if(stream||opening)stopCamera()}});
updateMode();draw();renderRecords();
if('serviceWorker' in navigator&&location.protocol==='https:')navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(r=>r.update()).catch(()=>{});
