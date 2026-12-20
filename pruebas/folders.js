/* Colosseum - hierarchical client / lot history. Additive, no database migration. */
(function(){
'use strict';
const DEFAULT_LOT='General';
const norm=v=>String(v||'').trim();
const clientOf=r=>norm(r.clientFolder)||norm(r.fields?.cliente)||'Sin cliente';
const lotOf=r=>norm(r.lotFolder)||DEFAULT_LOT;
let filterClient='',filterLot='',currentClient='',currentLot='';
window.getActiveLotReports=()=>filterClient&&filterLot?historyReports.filter(r=>clientOf(r)===filterClient&&lotOf(r)===filterLot):[];
const escapeHTML=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const key=(c,l)=>JSON.stringify([c,l]);
const folderPrefs=()=>{try{return JSON.parse(localStorage.getItem('colosseumFolders_PRUEBAS_V1')||'{"clients":[],"lots":[]}')}catch{return {clients:[],lots:[]}}};
function remember(c,l){const p=folderPrefs();p.clients=p.clients||[];p.lots=p.lots||[];if(!p.clients.includes(c))p.clients.push(c);if(l&&!p.lots.some(x=>x[0]===c&&x[1]===l))p.lots.push([c,l]);localStorage.setItem('colosseumFolders_PRUEBAS_V1',JSON.stringify(p));}
window.assignReportFolder=function(data){
 const c=norm(data.fields?.cliente)||'Sin cliente';
 const l=norm(data.fields?.lote)||norm(data.lotFolder)||DEFAULT_LOT;
 data.clientFolder=c;data.lotFolder=l;
 data.fields.lote=l;
 remember(c,l);
};
window.resetReportFolderSelection=function(){
 const c=currentClient||'';const l=currentClient?(currentLot||DEFAULT_LOT):'';
 const client=document.querySelector('#cliente'),lot=document.querySelector('#lote');
 if(client)client.value=c;if(lot)lot.value=l;
 state.clientFolder=c;state.lotFolder=l;
};
function newReportInLot(c,l){
 currentClient=c;currentLot=l;
 clearForm();window.resetReportFolderSelection();autosaveDraft();
 const dialog=document.querySelector('#historyDialog');if(dialog?.open)dialog.close();
 document.querySelector('#cliente')?.focus();
}
async function putReport(r){
 const d=await db();
 try{
  await new Promise((resolve,reject)=>{
   const tx=d.transaction("reports","readwrite"),store=tx.objectStore("reports");
   const request=store.get(r.id);
   request.onsuccess=()=>{
    const previous=request.result;
    if(!previous){tx.abort();return;}
    const editedAt=new Date().toISOString();
    const updated={...previous,clientFolder:r.clientFolder,lotFolder:r.lotFolder,updatedAt:editedAt,
      fields:{...previous.fields,cliente:r.fields?.cliente,lote:r.fields?.lote??previous.fields?.lote}};
    try{
     window.ColosseumEditDates?.stamp(updated,previous,editedAt);
     store.put(updated);
    }catch(error){tx.abort();reject(error);}
   };
   tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error("No se pudo mover el reporte"));
  });
 }finally{d.close();}
}
async function move(r,c,l){r.clientFolder=c;r.lotFolder=l;r.fields=r.fields||{};r.fields.cliente=c;r.fields.lote=l;r.updatedAt=new Date().toISOString();remember(c,l);await putReport(r);await renderHistory();}
function node(tag,cls,content){const el=document.createElement(tag);if(cls)el.className=cls;if(content!==undefined)el.textContent=content;return el;}
function btn(label,handler){const b=node('button','folder-button',label);b.type='button';b.onclick=handler;return b;}
function chooseFolder(defaultClient,defaultLot){const clients=[...new Set([...historyReports.map(clientOf),...(folderPrefs().clients||[])])].sort((a,b)=>a.localeCompare(b));const c=prompt('Cliente de destino (existente o nuevo):\n'+clients.join(' · '),defaultClient);if(c===null||!norm(c))return null;const lots=[...new Set([...historyReports.filter(r=>clientOf(r)===norm(c)).map(lotOf),...(folderPrefs().lots||[]).filter(x=>x[0]===norm(c)).map(x=>x[1])])];const l=prompt('Lote de destino (existente o nuevo):\n'+lots.join(' · '),defaultLot||DEFAULT_LOT);if(l===null||!norm(l))return null;return [norm(c),norm(l)];}
window.renderFolderHistory=function(root,reports){
 const allowed=new Set(filterClient&&filterLot?reports.filter(r=>clientOf(r)===filterClient&&lotOf(r)===filterLot).map(r=>r.id):[]);for(const id of selectedReportIds)if(!allowed.has(id))selectedReportIds.delete(id);
 root.innerHTML='';const pref=folderPrefs();const clients=[...new Set([...reports.map(clientOf),...(pref.clients||[])])].sort((a,b)=>a.localeCompare(b));
 const head=node('div','folder-breadcrumb');head.append(btn('CLIENTES',()=>{filterClient='';filterLot='';renderHistory()}));if(filterClient){head.append(node('span','',' › '));head.append(btn(filterClient,()=>{filterLot='';renderHistory()}));}if(filterLot)head.append(node('span','',' › '+filterLot));root.append(head);
 if(!filterClient){clients.forEach(c=>{const rs=reports.filter(r=>clientOf(r)===c);const row=node('div','folder-entry folder-client');row.append(btn('📁 '+c+' ('+rs.length+')',()=>{filterClient=c;filterLot='';renderHistory()}));row.append(btn('RENOMBRAR',async()=>{const next=prompt('Nuevo nombre del cliente:',c);if(!next||!norm(next)||norm(next)===c)return;for(const r of rs){r.clientFolder=norm(next);r.fields=r.fields||{};r.fields.cliente=norm(next);await putReport(r)}const p=folderPrefs();p.clients=(p.clients||[]).map(x=>x===c?norm(next):x);p.lots=(p.lots||[]).map(x=>x[0]===c?[norm(next),x[1]]:x);localStorage.setItem('colosseumFolders_PRUEBAS_V1',JSON.stringify(p));await renderHistory()}));root.append(row)});return;}
 const lots=[...new Set([...reports.filter(r=>clientOf(r)===filterClient).map(lotOf),...(pref.lots||[]).filter(x=>x[0]===filterClient).map(x=>x[1])])].sort((a,b)=>a.localeCompare(b));
 if(!filterLot){const addLot=btn('＋ NUEVO LOTE',()=>document.querySelector('#createLotFolder')?.click());addLot.classList.add('folder-text-action');root.append(addLot);lots.forEach(l=>{const rs=reports.filter(r=>clientOf(r)===filterClient&&lotOf(r)===l);const row=node('div','folder-entry folder-lot');row.append(btn('📁 '+l+' ('+rs.length+')',()=>{filterLot=l;renderHistory()}));row.append(btn('RENOMBRAR',async()=>{const next=prompt('Nuevo nombre del lote:',l);if(!next||!norm(next)||norm(next)===l)return;for(const r of rs){r.lotFolder=norm(next);r.fields=r.fields||{};r.fields.lote=norm(next);await putReport(r)}const p=folderPrefs();p.lots=(p.lots||[]).map(x=>x[0]===filterClient&&x[1]===l?[filterClient,norm(next)]:x);localStorage.setItem('colosseumFolders_PRUEBAS_V1',JSON.stringify(p));await renderHistory()}));root.append(row)});return;}
 const addReport=btn('＋ NUEVO REPORTE',()=>newReportInLot(filterClient,filterLot));addReport.classList.add('folder-text-action');root.append(addReport);
 const actions=node('div','folder-bulk-actions');
 const visible=reports.filter(r=>clientOf(r)===filterClient&&lotOf(r)===filterLot);
 const allSelected=()=>visible.length>0&&visible.every(r=>selectedReportIds.has(r.id));
 const toggle=btn('SELECCIONAR TODAS LAS DEL LOTE',()=>{
  const wasAll=allSelected();selectedReportIds.clear();
  if(!wasAll)visible.forEach(r=>selectedReportIds.add(r.id));
  root.querySelectorAll('.history-check').forEach(ch=>{ch.checked=selectedReportIds.has(ch.closest('.history-item')?.dataset.reportId)});
  updateRemitoControls();updateBulk();
 });
 actions.append(toggle);
 const bulkMove=btn('MOVER SELECCIONADAS',async()=>{
  const visible=reports.filter(r=>selectedReportIds.has(r.id));
  if(!visible.length){alert('Seleccioná al menos una carta.');return;}
  const dest=chooseFolder(filterClient,filterLot);
  if(!dest)return;
  if(!confirm('¿Mover '+visible.length+' reporte(s) a '+dest[0]+' / '+dest[1]+'?'))return;
  remember(dest[0],dest[1]);
  for(const r of visible){r.clientFolder=dest[0];r.lotFolder=dest[1];r.fields=r.fields||{};r.fields.cliente=dest[0];r.fields.lote=dest[1];r.updatedAt=new Date().toISOString();await putReport(r);selectedReportIds.delete(r.id);}
  await renderHistory();toast(visible.length+' REPORTES MOVIDOS');
 });
 const updateBulk=()=>{toggle.textContent=allSelected()?'DESELECCIONAR TODAS LAS DEL LOTE':'SELECCIONAR TODAS LAS DEL LOTE';toggle.disabled=!visible.length;const n=reports.filter(r=>selectedReportIds.has(r.id)).length;bulkMove.textContent='MOVER';bulkMove.disabled=n===0;};
 updateBulk();actions.append(bulkMove);
 root.append(actions);
 const matching=reports.filter(r=>clientOf(r)===filterClient&&lotOf(r)===filterLot);if(!matching.length)root.append(node('p','small','Este lote todavía no tiene reportes.'));
 matching.forEach(r=>{const item=node('div','history-item');item.dataset.reportId=r.id;const check=node('input','history-check');check.type='checkbox';check.checked=selectedReportIds.has(r.id);check.setAttribute('aria-label','Seleccionar '+(r.fields?.carta||'reporte'));check.onchange=()=>{if(check.checked)selectedReportIds.add(r.id);else selectedReportIds.delete(r.id);updateRemitoControls();updateBulk()};const detail=node('div','');detail.innerHTML='<strong>'+escapeHTML(r.fields?.carta||'Sin nombre')+'</strong><div class="small">'+escapeHTML(r.fields?.fecha||'')+'</div>';const cost=node('div','history-cost',formatHistoryCost(r.fields?.precioTrabajo));item.append(check,detail,cost,btn('ABRIR',async()=>{currentClient=filterClient;currentLot=filterLot;apply(await getFullReport(r.id));document.querySelector('#historyDialog').close();autosaveDraft()}),Object.assign(btn('🗑',()=>{if(confirm('¿Eliminar este reporte? Esta acción no se puede deshacer.'))deleteReport(r.id)}),{className:'folder-button folder-trash',title:'Eliminar reporte'}));root.append(item)});
};
function setup(){const toolbar=document.querySelector('#folderToolbar');if(!toolbar)return;document.querySelector('#createClientFolder').onclick=()=>{const c=prompt('Nombre del nuevo cliente:');if(!norm(c))return;remember(norm(c),null);filterClient=norm(c);filterLot='';renderHistory()};document.querySelector('#createLotFolder').onclick=()=>{const c=filterClient||norm(prompt('Cliente para este lote:'));if(!c)return;const l=prompt('Nombre del lote:');if(!norm(l))return;remember(c,norm(l));filterClient=c;filterLot=norm(l);currentClient=c;currentLot=norm(l);renderHistory()};document.querySelector('#showAllFolders').onclick=()=>{filterClient='';filterLot='';renderHistory()};}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',setup);else setup();
})();