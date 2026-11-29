const DATASET_ID=DATA.dataset_id;
const LOCAL_ONLY=window.FASHION_REVIEW_LOCAL_ONLY===true;
const API=LOCAL_ONLY?"":(window.FASHION_REVIEW_API_BASE||DATA.collect_api);
const API_CREDENTIALS=API&&new URL(API,location.href).origin!==location.origin?"include":"same-origin";
const CAPTURE=new URLSearchParams(location.search).get("mojo_capture")==="1";
const STORAGE_PREFIX=`fashion_tryon_blind_${DATASET_ID}${LOCAL_ONLY?"_csv":""}`;
let caseOrder=DATA.cases.map((_,i)=>i),state={},visible=[...caseOrder],cursor=0,syncing=false,backendReady=CAPTURE,reviewerKey=CAPTURE?"capture":"pending",restoredCases=0,reviewerName="";
let reviewerProfile=null,profileReady=CAPTURE,profileSaving=false,sessionReady=false;
let preloadQueue=[],preloadActive=0,warmupTimer=null;
const preloadSeen=new Set();
function pumpPreloads(){
 while(preloadActive<2&&preloadQueue.length){
  const url=preloadQueue.shift();if(preloadSeen.has(url))continue;
  preloadSeen.add(url);preloadActive++;
  const image=new Image();image.decoding="async";image.fetchPriority="low";
  const finish=()=>{image.onload=null;image.onerror=null;preloadActive--;pumpPreloads()};
  image.onload=finish;image.onerror=()=>{preloadSeen.delete(url);finish()};image.src=url;
 }
}
function warmNextCase(){
 clearTimeout(warmupTimer);preloadQueue=[];
 if(CAPTURE||!backendReady||navigator.connection?.saveData)return;
 const next=DATA.cases[visible[cursor+1]];if(!next)return;
 warmupTimer=setTimeout(()=>{
  if(document.hidden)return;
  preloadQueue=[next.reference,...next.groups.flatMap(group=>group.candidates.map(item=>item.image))];
  pumpPreloads();
 },150);
}
const $=id=>document.getElementById(id);
const stateKey=()=>`${STORAGE_PREFIX}_${reviewerKey}`;
const queueKey=()=>`${stateKey()}_events`;
const progressKey=()=>`${stateKey()}_progress`;
const localProfileKey=`${STORAGE_PREFIX}_profile`;
function loadJson(key,fallback){try{return JSON.parse(localStorage.getItem(key)||JSON.stringify(fallback))}catch(_){return fallback}}
function persistState(){localStorage.setItem(stateKey(),JSON.stringify(state))}
function caseState(c){return state[c.case_id]||{scores:{},favorite:"",notes:""}}
function hasReview(s){return !!(s.favorite||s.notes||Object.values(s.scores||{}).some(score=>score?.demand||score?.aesthetic))}
function isComplete(c){const s=caseState(c);return !!s.favorite&&c.groups.every(x=>s.scores[x.blind_label]?.demand&&s.scores[x.blind_label]?.aesthetic)}
function eventId(){return crypto.randomUUID?crypto.randomUUID():`${Date.now()}-${Math.random().toString(16).slice(2)}`}
function setStatus(message){$("saveStatus").textContent=`${reviewerName?`${reviewerName} · `:""}${restoredCases?`已恢复 ${restoredCases} 条 · `:""}${message}`}
function saveLocalReview(){
 try{persistState();setStatus("已保存在此浏览器，评完请下载 CSV")}
 catch(_){setStatus("浏览器保存失败，请立即下载 CSV，暂勿关闭页面")}
 renderCounts();
}
function loadLocalReview(){
 const saved=loadJson(localProfileKey,null);
 sessionReady=true;
 if(!saved?.id||!saved.name||!saved.gender){render();setStatus("请填写评审信息");return}
 reviewerProfile=saved;reviewerKey=saved.id;reviewerName=`${saved.name} · ${saved.gender}`;
 caseOrder=ReviewOrder.caseOrder(DATA.cases.map(c=>c.case_id),DATASET_ID,reviewerKey);
 state=loadJson(stateKey(),{})||{};
 restoredCases=Object.values(state).filter(hasReview).length;
 profileReady=true;backendReady=true;applyFilter(true);
 setStatus("评分只保存在此浏览器，评完请下载 CSV");
}
function queueEvent(event){
 const queue=loadJson(queueKey(),[]);queue.push(event);localStorage.setItem(queueKey(),JSON.stringify(queue));
 setStatus(`待同步 ${queue.length} 条`);void flushQueue();
}
async function flushQueue(){
 if(CAPTURE||syncing||!API||!backendReady)return;syncing=true;
 try{
  while(true){
   const queue=loadJson(queueKey(),[]);
   if(!queue.length){setStatus("已同步");break}
   const active=queue[0];
   const response=await fetch(`${API}/review-events`,{method:"POST",credentials:API_CREDENTIALS,headers:{"Content-Type":"application/json"},body:JSON.stringify(active)});
   if(!response.ok)throw new Error(`HTTP ${response.status}`);
   const latest=loadJson(queueKey(),[]),index=latest.findIndex(event=>event.event_id===active.event_id);
   if(index>=0)latest.splice(index,1);
   localStorage.setItem(queueKey(),JSON.stringify(latest));setStatus(latest.length?`待同步 ${latest.length} 条`:"已同步");
  }
 }catch(error){setStatus(`同步失败，待重试（${error.message}）`);setTimeout(()=>void flushQueue(),3000)}finally{syncing=false}
}
function recordEvent({type,group="",field="",previous="",value="",caseId="",capturedSnapshot=null}){
 if(LOCAL_ONLY){saveLocalReview();return}
 const c=caseId?DATA.cases.find(item=>item.case_id===caseId):current(),raw=capturedSnapshot||caseState(c);
 if(!c)throw new Error(`Unknown case for event: ${caseId}`);
 const snapshot={scores:structuredClone(raw.scores||{}),favorite:raw.favorite||"",notes:raw.notes||""};
 persistState();renderCounts();
 queueEvent({dataset_id:DATASET_ID,event_id:eventId(),case_id:c.case_id,event_type:type,blind_group:group,field_name:field,previous_value:String(previous??""),new_value:String(value??""),client_at:new Date().toISOString(),snapshot});
}
async function loadRemote(){
 if(CAPTURE||!API){backendReady=true;render();setStatus("封面预览");return}
 backendReady=false;render();setStatus("正在连接后台");
 try{
  const response=await fetch(`${API}/reviews?dataset_id=${encodeURIComponent(DATASET_ID)}`,{credentials:API_CREDENTIALS});
  if(!response.ok)throw new Error(`HTTP ${response.status}`);
  const payload=await response.json();reviewerProfile=payload.reviewer.profile||null;profileReady=!!reviewerProfile;sessionReady=true;reviewerName=reviewerProfile?`${reviewerProfile.name} · ${reviewerProfile.gender}`:payload.reviewer.username;reviewerKey=payload.reviewer.storage_key;caseOrder=ReviewOrder.caseOrder(DATA.cases.map(c=>c.case_id),DATASET_ID,reviewerKey);state=payload.reviews||{};
  const pending=loadJson(queueKey(),[]);for(const event of pending)state[event.case_id]=event.snapshot;
  restoredCases=Object.values(state).filter(hasReview).length;backendReady=profileReady;persistState();applyFilter(true);setStatus(profileReady?(pending.length?`待同步 ${pending.length} 条`:"已同步"):"请填写评审信息");void flushQueue();
 }catch(error){backendReady=false;render();setStatus(`后台连接失败（${error.message}）`);$("profileMessage").textContent="暂时无法连接后台，请刷新页面或恢复网络后重试。";$("profileMessage").dataset.error="true"}
}
function current(){return DATA.cases[visible[cursor]]}
function persistProgress(){
 if(CAPTURE||!backendReady)return;
 const c=current();if(!c)return;
 try{localStorage.setItem(progressKey(),JSON.stringify({case_id:c.case_id}))}
 catch(error){if(!LOCAL_ONLY)throw error}
}
function renderCounts(){const selected=DATA.cases.filter(c=>!!caseState(c).favorite).length,complete=DATA.cases.filter(isComplete).length;$("counts").textContent=`${cursor+1} / ${visible.length} · 已选最佳 ${selected} / ${DATA.cases.length} · 评分完整 ${complete} / ${DATA.cases.length}`;if(LOCAL_ONLY)$("exportCsv").disabled=!DATA.cases.some(c=>hasReview(caseState(c)))}
function renderFavorite(){
 const favorite=caseState(current()).favorite;
 document.querySelectorAll("[data-pick]").forEach(button=>{
  const selected=button.dataset.pick===favorite,article=button.closest(".option");
  article.classList.toggle("favorite",selected);
  article.querySelector(".favorite-mark").textContent=selected?"已选最佳组":"";
  button.textContent=selected?"取消最佳组":"选为最佳组";
 });
}
function render(){
 $("profilePanel").hidden=CAPTURE||profileReady;$("reviewMain").hidden=!profileReady;
 $("editProfile").hidden=CAPTURE||!profileReady;$("editProfile").disabled=!backendReady;
 $("exportCsv").hidden=!profileReady;$("filter").hidden=!profileReady;$("prev").hidden=!profileReady;$("next").hidden=!profileReady;
 $("saveProfile").disabled=!sessionReady||profileSaving;$("cancelProfile").hidden=!reviewerProfile;
 if(!profileReady){
  $("saveProfile").textContent=reviewerProfile?"保存并继续":"开始评审";
  $("profileMessage").textContent=sessionReady?"": "正在读取评审信息…";
  if(reviewerProfile){$("reviewerName").value=reviewerProfile.name;$("reviewerGender").value=reviewerProfile.gender}
  renderCounts();return;
 }
 const c=current(),s=caseState(c);$("caseTitle").textContent=`${c.case_id} · ${c.request_id}`;$("caseMeta").textContent=[c.gender,c.season,c.scene].filter(Boolean).join(" · ");
 $("reference").decoding="async";$("reference").src=c.reference;$("demand").textContent=c.user_demand;$("notes").value=s.notes||"";$("notes").disabled=!backendReady;$("options").innerHTML="";
 for(const group of c.groups){
  const score=s.scores[group.blind_label]||{demand:"",aesthetic:""},selected=s.favorite===group.blind_label;
  const images=group.candidates.map(item=>`<div class="candidate-wrap"><span class="rank">Top ${item.rank}</span><img class="candidate" decoding="async" src="${item.image}" alt="匿名组 ${group.blind_label} 的 Top ${item.rank}"></div>`).join("");
  const el=document.createElement("article");el.className=`option${selected?" favorite":""}`;
  el.innerHTML=`<div class="option-head"><span class="blind-label">组 ${group.blind_label}</span><span class="favorite-mark">${selected?"已选最佳组":""}</span></div><div class="candidate-grid">${images}</div><div class="score-row"><div class="score"><label>整组需求满足</label><select aria-label="组 ${group.blind_label} 需求满足" data-label="${group.blind_label}" data-kind="demand" ${backendReady?"":"disabled"}><option value="">未评</option>${[1,2,3,4,5].map(v=>`<option value="${v}" ${String(score.demand)===String(v)?"selected":""}>${v}</option>`).join("")}</select></div><div class="score"><label>整组审美质量</label><select aria-label="组 ${group.blind_label} 审美质量" data-label="${group.blind_label}" data-kind="aesthetic" ${backendReady?"":"disabled"}><option value="">未评</option>${[1,2,3,4,5].map(v=>`<option value="${v}" ${String(score.aesthetic)===String(v)?"selected":""}>${v}</option>`).join("")}</select></div></div><button class="pick" data-pick="${group.blind_label}" ${backendReady?"":"disabled"}>${selected?"取消最佳组":"选为最佳组"}</button>`;
  $("options").appendChild(el);
 }
 document.querySelectorAll("select[data-kind]").forEach(el=>el.onchange=()=>{const x=caseState(c),group=el.dataset.label,kind=el.dataset.kind;x.scores[group]??={};const previous=x.scores[group][kind]||"";x.scores[group][kind]=el.value;state[c.case_id]=x;recordEvent({type:"score_change",group,field:kind,previous,value:el.value})});
 document.querySelectorAll("[data-pick]").forEach(el=>el.onclick=()=>{const x=caseState(c),previous=x.favorite||"",next=previous===el.dataset.pick?"":el.dataset.pick;x.favorite=next;state[c.case_id]=x;recordEvent({type:"favorite_change",group:el.dataset.pick,field:"favorite",previous,value:next});renderFavorite()});
 document.querySelectorAll(".candidate").forEach(el=>el.onclick=()=>{$("zoom").src=el.src;$("viewer").showModal()});
 $("prev").disabled=cursor===0;$("next").disabled=cursor===visible.length-1;renderCounts();warmNextCase();
}
function applyFilter(resume=false){const previous=current()?.case_id||"",mode=$("filter").value;visible=caseOrder.map(i=>({c:DATA.cases[i],i})).filter(x=>mode==="all"||(mode==="complete"&&isComplete(x.c))||(mode==="pending"&&!isComplete(x.c))).map(x=>x.i);if(!visible.length){visible=[...caseOrder];$("filter").value="all"}let target=previous;if(resume){const saved=loadJson(progressKey(),{}),savedCase=DATA.cases.find(c=>c.case_id===saved.case_id);target=savedCase&&!isComplete(savedCase)?savedCase.case_id:"";if(!target){const pendingIndex=visible.find(index=>!isComplete(DATA.cases[index]));target=pendingIndex===undefined?"":DATA.cases[pendingIndex].case_id}}const index=visible.findIndex(item=>DATA.cases[item].case_id===target);cursor=index>=0?index:0;render();persistProgress()}
function csvCell(value){const s=String(value??"");return /[",\r\n]/.test(s)?`"${s.replaceAll('"','""')}"`:s}
function csvUserText(value){return /^[\t\r\n]|^\s*[=+\-@＝＋－＠]/u.test(value)?`'${value}`:value}
function exportLocalCsv(){
 const rows=[["dataset_id","reviewer_id","reviewer_name","reviewer_gender","case_id","request_id","blind_group","display_position","demand_score","aesthetic_score","favorite_group","case_notes"]];
 for(const c of DATA.cases){
  const s=caseState(c);
  if(!hasReview(s))continue;
  for(const group of c.groups){
   const score=s.scores[group.blind_label]||{};
   rows.push([DATASET_ID,reviewerKey,csvUserText(reviewerProfile.name),reviewerProfile.gender,c.case_id,c.request_id,group.blind_label,group.display_position,score.demand||"",score.aesthetic||"",s.favorite===group.blind_label?1:0,csvUserText(s.notes||"")]);
  }
 }
 if(rows.length===1)return;
 const timestamp=new Date().toISOString().slice(0,19).replaceAll(":","").replace("T","-");
 downloadBlob("\ufeff"+rows.map(row=>row.map(csvCell).join(",")).join("\r\n")+"\r\n","text/csv;charset=utf-8",`blind_review_${DATASET_ID}_${reviewerKey.slice(0,8)}_${timestamp}.csv`);
}
function exportCsv(){const header=["case_id","request_id","user_demand","gender","season","scene","source_group","blind_group","display_position","demand_score","aesthetic_score","favorite_group","case_notes"],rows=[header];for(const c of DATA.cases){const s=caseState(c);for(const group of c.groups){const score=s.scores[group.blind_label]||{};rows.push([c.case_id,c.request_id,c.user_demand,c.gender,c.season,c.scene,c.source_group,group.blind_label,group.display_position,score.demand||"",score.aesthetic||"",s.favorite===group.blind_label?1:0,s.notes||""])}}downloadBlob("\ufeff"+rows.map(row=>row.map(csvCell).join(",")).join("\r\n"),"text/csv;charset=utf-8",`blind_review_${DATASET_ID}.csv`)}
function downloadBlob(content,type,name){const blob=content instanceof Blob?content:new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
let notesTimer=null,notesPrevious="",pendingNote=null;
function flushPendingNote(){clearTimeout(notesTimer);notesTimer=null;if(!pendingNote)return;const note=pendingNote;pendingNote=null;recordEvent(note);notesPrevious=note.value}
$("notes").onfocus=()=>{notesPrevious=caseState(current()).notes||""};
$("notes").onblur=flushPendingNote;
$("notes").oninput=()=>{const c=current(),x=caseState(c);x.notes=$("notes").value;state[c.case_id]=x;if(LOCAL_ONLY){saveLocalReview();return}persistState();renderCounts();clearTimeout(notesTimer);pendingNote={type:"notes_change",field:"notes",previous:notesPrevious,value:x.notes,caseId:c.case_id,capturedSnapshot:structuredClone(x)};notesTimer=setTimeout(flushPendingNote,600)};
$("prev").onclick=()=>{flushPendingNote();if(cursor>0){cursor--;render();persistProgress();scrollTo({top:0,behavior:"smooth"})}};$("next").onclick=()=>{flushPendingNote();if(cursor<visible.length-1){cursor++;render();persistProgress();scrollTo({top:0,behavior:"smooth"})}};
$("filter").onchange=()=>applyFilter(false);$("exportCsv").onclick=LOCAL_ONLY?exportLocalCsv:exportCsv;$("downloadPage").hidden=true;$("share").hidden=true;$("close").onclick=()=>$("viewer").close();$("viewer").onclick=e=>{if(e.target===$("viewer"))$("viewer").close()};
document.addEventListener("keydown",e=>{if(!profileReady||e.target.matches("input,textarea,select,button"))return;if(e.key==="ArrowLeft"&&cursor>0){cursor--;render();persistProgress()}if(e.key==="ArrowRight"&&cursor<visible.length-1){cursor++;render();persistProgress()}});
$("editProfile").onclick=()=>{flushPendingNote();profileReady=false;backendReady=false;render();$("reviewerName").focus()};
$("cancelProfile").onclick=()=>{profileReady=!!reviewerProfile;backendReady=profileReady;render();void flushQueue()};
$("profileForm").onsubmit=async event=>{
 event.preventDefault();if(!sessionReady||profileSaving)return;
 const name=$("reviewerName").value.trim(),gender=$("reviewerGender").value;
 if(!name){$("profileMessage").textContent="请填写姓名或昵称。";$("profileMessage").dataset.error="true";$("reviewerName").focus();return}
 if(LOCAL_ONLY){
  const saved={id:reviewerProfile?.id||eventId(),name,gender};
  try{localStorage.setItem(localProfileKey,JSON.stringify(saved))}
  catch(_){$("profileMessage").textContent="浏览器无法保存，请换到允许网页存储的窗口后重试。";$("profileMessage").dataset.error="true";return}
  const first=!reviewerProfile;
  reviewerProfile=saved;reviewerKey=saved.id;reviewerName=`${name} · ${gender}`;
  profileReady=true;backendReady=true;
  if(first){caseOrder=ReviewOrder.caseOrder(DATA.cases.map(c=>c.case_id),DATASET_ID,reviewerKey);applyFilter(true)}
  else render();
  setStatus("评分只保存在此浏览器，评完请下载 CSV");
  return;
 }
 profileSaving=true;$("saveProfile").disabled=true;$("cancelProfile").disabled=true;$("profileMessage").dataset.error="false";$("profileMessage").textContent="正在保存…";
 try{
  const response=await fetch(`${API}/reviewer-profile`,{method:"POST",credentials:API_CREDENTIALS,headers:{"Content-Type":"application/json"},body:JSON.stringify({name,gender})});
  if(!response.ok)throw new Error(`HTTP ${response.status}`);
  reviewerProfile=(await response.json()).profile;reviewerName=`${reviewerProfile.name} · ${reviewerProfile.gender}`;profileReady=true;backendReady=true;
  render();persistProgress();setStatus("已同步");void flushQueue();
 }catch(error){$("profileMessage").textContent="信息未保存，请检查网络后重试。";$("profileMessage").dataset.error="true"}
 finally{profileSaving=false;$("saveProfile").disabled=false;$("cancelProfile").disabled=false}
};
if(LOCAL_ONLY&&!CAPTURE){
 const button=$("exportCsv");button.textContent="下载评分 CSV";button.title="下载后把 CSV 发给组织者";
 $("profilePanel").querySelector("p").textContent="填写名字或昵称和性别即可开始。进度只保存在当前浏览器，评完请下载评分 CSV 发给组织者。";
 loadLocalReview();
}else{
 window.addEventListener("online",()=>void loadRemote());window.addEventListener("pagehide",flushPendingNote);render();void loadRemote();
}
