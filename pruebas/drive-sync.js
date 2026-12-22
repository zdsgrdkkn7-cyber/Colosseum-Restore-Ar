/* Colosseum — sincronización de reportes locales con la carpeta oficial de Drive. */
(()=>{
"use strict";
const DB="colosseumRestoration_PRUEBAS",STORE="reports",FOLDER="Colosseum Restore - OFICIAL",PHOTO_FOLDER="photos",MANIFEST="database.json";
const CLIENT_ID="406713503360-1sgm1cu6c4rm1gujse69basbh6s9h5o0.apps.googleusercontent.com";
const SCOPE="https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.readonly";
const $=id=>document.getElementById(id);
let client=null,token=null,expires=0,busy=false;
const SESSION_KEY="colosseum_drive_token_OFFICIAL_v2";
function restoreSession(){
 try{
  const saved=JSON.parse(sessionStorage.getItem(SESSION_KEY)||"null");
  if(saved&&typeof saved.token==="string"&&Number(saved.expires)>Date.now()+60000){
   token=saved.token;expires=Number(saved.expires);
   status("Conexión con Drive restaurada en esta sesión.");
  }else sessionStorage.removeItem(SESSION_KEY);
 }catch{sessionStorage.removeItem(SESSION_KEY);}
}
function saveSession(){try{sessionStorage.setItem(SESSION_KEY,JSON.stringify({token,expires}));}catch{}}
function clearSession(){try{sessionStorage.removeItem(SESSION_KEY);}catch{}}
function status(s){if($("driveActivityStatus"))$("driveActivityStatus").textContent=s;}
function connected(){return !!token&&Date.now()<expires-60000;}
function buttons(){
 const active=connected(),toggle=$("driveConnectBtn"),indicator=$("driveConnectionStatus");
 if(toggle){toggle.textContent=active?"DESCONECTAR":"CONECTAR";toggle.disabled=busy;}
 if(indicator){indicator.textContent=active?"● Conectado":"● Desconectado";indicator.style.color=active?"#65d887":"#ff6767";}
 for(const id of ["exportDatabaseBtn","importDatabaseBtn"]){
  const el=$(id);if(!el)continue;
  el.hidden=active;
  el.disabled=busy||active;
  el.title=id==="exportDatabaseBtn"?"Exportar ZIP al dispositivo":"Importar ZIP o JSON del dispositivo";
 }
 const sync=$("syncDatabaseBtn");
 if(sync){sync.hidden=!active&&!busy;sync.disabled=!active||busy;sync.textContent=busy?"Sincronizando…":"Sincronizar";}
 const trash=$("clearTestDatabaseBtn");
 if(trash)trash.disabled=busy;
}
function auth(){if(!window.google?.accounts?.oauth2)throw Error("No cargó Google Identity Services");if(client)return;client=google.accounts.oauth2.initTokenClient({client_id:CLIENT_ID,scope:SCOPE,callback:r=>{if(r.error){status("Autorización fallida: "+r.error);return;}token=r.access_token;expires=Date.now()+(Number(r.expires_in)||3600)*1000;saveSession();status("Conectado. Podés sincronizar los reportes con Drive.");buttons();}});}
let wake=null;
async function keepAwake(){if(!busy||document.visibilityState!=="visible"||wake&&!wake.released)return;try{wake=await navigator.wakeLock?.request("screen");}catch{}}
document.addEventListener("visibilitychange",()=>{if(busy)keepAwake();});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const CACHE_DB="colosseumTransferCache_V1";
async function cacheOp(mode,fn){
 const db=await new Promise((ok,no)=>{const r=indexedDB.open(CACHE_DB,1);r.onupgradeneeded=()=>r.result.createObjectStore("photos");r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});
 try{return await new Promise((ok,no)=>{const tx=db.transaction("photos",mode),r=fn(tx.objectStore("photos"));tx.oncomplete=()=>ok(r.result);tx.onabort=()=>no(tx.error);tx.onerror=()=>no(tx.error);});}finally{db.close();}
}
async function cachedPhoto(key){try{return await cacheOp("readonly",s=>s.get(key));}catch{return null;}}
async function api(url,opts={},retry=true){
 if(!connected())throw Error("La sesión de Google venció. Tocá CONECTAR GOOGLE DRIVE.");
 let res;
 const safe=retry&&(!opts.method||opts.method==="GET"||opts.method==="PATCH");
 for(let attempt=0;;attempt++){
  if(!connected())throw Error("La sesión de Google venció. Reconectá Drive y retomá.");
  try{res=await fetch(url,{...opts,headers:{Authorization:"Bearer "+token,...opts.headers}});}
  catch(e){if(!safe||attempt>=3)throw e;await pause(1000*2**attempt);continue;}
  if(safe&&attempt<3&&(res.status===429||res.status>=500)){await pause(1000*2**attempt);continue;}
  break;
 }
 if(!res.ok){let details="";try{details=(await res.text()).slice(0,250);}catch{}throw Error("Drive HTTP "+res.status+": "+details);}
 return res;
}
const q=s=>encodeURIComponent(s);
async function list(parent,name,mime){
 const terms=["trashed = false","name = '"+name.replace(/'/g,"\\'")+"'"];
 if(parent)terms.push("'"+parent+"' in parents");
 if(mime)terms.push("mimeType = '"+mime+"'");
 const u="https://www.googleapis.com/drive/v3/files?q="+q(terms.join(" and "))+"&fields="+q("nextPageToken,files(id,name,mimeType,size)")+"&page_size=100";
 const data=await (await api(u)).json();return data.files||[];
}
async function createFolder(name,parent){
 const metadata={name,mimeType:"application/vnd.google-apps.folder"};if(parent)metadata.parents=[parent];
 return (await (await api("https://www.googleapis.com/drive/v3/files?fields=id,name",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(metadata)})).json()).id;
}
async function folder(name,parent,create){
 const found=await list(parent,name,"application/vnd.google-apps.folder");if(found.length)return found[0].id;
 if(!create)throw Error("No existe la carpeta "+name+" en esta cuenta. Primero subí un respaldo.");
 return createFolder(name,parent);
}
async function uploadBlob(name,blob,mime,parent,id,etag){
 // Multipart upload with binary Blob; photos are not re-encoded.
 const metadata={name,mimeType:mime};if(!id)metadata.parents=[parent];
 const boundary="colosseum_"+Math.random().toString(36).slice(2);
 const body=new Blob(["--"+boundary+"\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n",JSON.stringify(metadata),"\r\n--"+boundary+"\r\nContent-Type: "+mime+"\r\n\r\n",blob,"\r\n--"+boundary+"--"],{type:"multipart/related; boundary="+boundary});
 const method=id?"PATCH":"POST",url="https://www.googleapis.com/upload/drive/v3/files"+(id?"/"+id:"")+"?uploadType=multipart&fields=id,name";
 const headers={"Content-Type":"multipart/related; boundary="+boundary};
 if(etag)headers["If-Match"]=etag;
 return (await (await api(url,{method,headers,body},name!==MANIFEST)).json()).id;
}
async function readLocal(id){
 const db=await window.ColosseumReportStorage.open();
 try{
  return await new Promise((resolve,reject)=>{
   const tx=db.transaction(STORE,"readonly"),request=tx.objectStore(STORE).get(id);
   request.onsuccess=()=>resolve(request.result);
   tx.onabort=()=>reject(tx.error||Error("Lectura local interrumpida"));
  });
 }finally{db.close();}
}
function reportIds(records){
 const ids=new Set();
 for(const report of records){
  if(!report||(typeof report.id!=="string"&&typeof report.id!=="number")||ids.has(report.id))throw Error("ID de reporte inválido o duplicado.");
  ids.add(report.id);
 }
 return ids;
}
async function readManifest(root){
 const files=await list(root,MANIFEST);
 if(files.length>1)throw Error("Hay más de un database.json en la carpeta oficial.");
 if(!files.length)return null;
 const id=files[0].id;
 const version=(await (await api("https://www.googleapis.com/drive/v3/files/"+id+"?fields=version")).json()).version;
 const manifest=await (await api("https://www.googleapis.com/drive/v3/files/"+id+"?alt=media")).json();
 if(manifest.format!=="colosseum-split-backup"||manifest.version!==1||!Array.isArray(manifest.records)||manifest.records.length>10000)throw Error("Formato de respaldo incompatible.");
 return {id,manifest,ids:reportIds(manifest.records),version};
}
function mergeFolders(remote,local){
 const clients=[...new Set([...(remote?.clients||[]),...(local?.clients||[])])];
 const lots=new Map([...(remote?.lots||[]),...(local?.lots||[])].map(pair=>[JSON.stringify(pair),pair]));
 return {...remote,clients,lots:[...lots.values()]};
}
const folderPrefsKey="colosseumFolders_PRUEBAS_V1";
const jsonBlob=value=>new Blob([JSON.stringify(value)],{type:"application/json"});
function localFolders(){
 try{return JSON.parse(localStorage.getItem(folderPrefsKey)||"null");}
 catch{return null;}
}
function photoRefs(report,media){
 const refs=new Map();
 for(const {owner,key} of media.slots(report)){
  const ref=owner[key];
  if(!ref)continue;
  if(!media.isRef(ref)||!/^[a-f0-9]{64}\.(jpg|png|webp|gif|bin)$/.test(ref.filename)||ref.filename.split(".")[0]!==ref.sha256)throw Error("Referencia de fotografía inválida.");
  refs.set(ref.sha256,ref);
 }
 return refs;
}
async function photoInventory(parent){
 const byName=new Map();let page="";
 do{
  const query="'"+parent+"' in parents and trashed = false";
  const url="https://www.googleapis.com/drive/v3/files?q="+q(query)+"&fields="+q("nextPageToken,files(id,name)")+"&page_size=1000"+(page?"&pageToken="+q(page):"");
  const result=await (await api(url)).json();
  for(const file of result.files||[])byName.set(file.name,file.id);
  page=result.nextPageToken||"";
 }while(page);
 return byName;
}
async function checkPhoto(blob,ref){
 const bytes=new Uint8Array(await blob.arrayBuffer());
 const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
 const hex=Array.from(digest,x=>x.toString(16).padStart(2,"0")).join("");
 if(hex!==ref.sha256)throw Error("Una foto no coincide con su referencia.");
 return bytes;
}
function photoData(bytes,mime){
 let binary="";
 for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return "data:"+(mime||"application/octet-stream")+";base64,"+btoa(binary);
}
async function preparePhoto(ref,photos,inventory,localFile,forLocal,cacheKey){
 let id=inventory.get(ref.filename),uploaded=0,downloaded=0;
 if(!id&&localFile){
  for(let n=0;;n++){
   try{id=await uploadBlob(ref.filename,localFile.blob,ref.mime,photos);uploaded=1;break;}
   catch(e){
    if(n>=3||!connected()||/HTTP 4(?!29)/.test(e.message))throw e;
    await pause(1000*2**n);
    const [existing]=await list(photos,ref.filename);
    if(existing){id=existing.id;break;}
   }
  }
  inventory.set(ref.filename,id);
 }
 if(!id)throw Error("Falta la foto "+ref.filename);
 if(forLocal&&!localFile){
  let blob=await cachedPhoto(cacheKey);
  if(blob){try{await checkPhoto(blob,ref);}catch{blob=null;}}
  if(!blob){
   blob=await (await api("https://www.googleapis.com/drive/v3/files/"+id+"?alt=media")).blob();
   await checkPhoto(blob,ref);
   await cacheOp("readwrite",store=>store.put(blob,cacheKey));
   downloaded=1;
  }
 }
 return {id,uploaded,downloaded};
}
async function replaceLocal(expected,report){
 const storage=window.ColosseumReportStorage,{DELETIONS}=storage;
 const db=await storage.open();
 try{
  return await new Promise((resolve,reject)=>{
   const tx=db.transaction([STORE,DELETIONS],"readwrite"),store=tx.objectStore(STORE);
   const marker=tx.objectStore(DELETIONS).get(report.id);
   let written=false;
   marker.onsuccess=()=>{
    if(storage.isDeleted(report,marker.result))return;
    const request=store.get(report.id);
    request.onsuccess=()=>{
     if(JSON.stringify(request.result)!==expected)return;
     written=true;
     if(request.result)store.put(report);else store.add(report);
    };
   };
   tx.oncomplete=()=>resolve(written);
   tx.onabort=()=>reject(tx.error||Error("No se pudo guardar en este dispositivo."));
  });
 }finally{db.close();}
}
async function publishManifest(root,source,manifest){
 let etag=null;
 if(source){
  const backups=await folder("Backups",root,true);
  const name="database-pre-sync-"+source.version+".json";
  const previous=await list(backups,name);
  const backupId=previous[0]?.id||await uploadBlob(name,jsonBlob(source.manifest),"application/json",backups);
  const backup=await (await api("https://www.googleapis.com/drive/v3/files/"+backupId+"?alt=media")).json();
  if(JSON.stringify(backup)!==JSON.stringify(source.manifest))throw Error("No se pudo verificar la copia de seguridad de Drive.");
  const latest=await readManifest(root);
  if(latest?.id!==source.id||latest?.version!==source.version)throw Error("Drive cambió mientras se sincronizaba. Volvé a tocar Sincronizar.");
  const response=await api("https://www.googleapis.com/drive/v3/files/"+source.id+"?fields=version");
  const current=await response.json();
  if(!source.version||current.version!==source.version)throw Error("Drive cambió antes de publicar. Volvé a sincronizar.");
  etag=response.headers.get("etag");
 }else if(await readManifest(root)){
  throw Error("Se creó la base de Drive durante la sincronización. Volvé a sincronizar.");
 }
 const id=await uploadBlob(MANIFEST,jsonBlob(manifest),"application/json",root,source?.id,etag);
 const saved=await readManifest(root);
 if(saved?.id!==id||JSON.stringify(saved.manifest)!==JSON.stringify(manifest))throw Error("No se pudo verificar la base en Drive.");
}
async function synchronize(){
 const media=window.ColosseumMediaV201,merge=window.ColosseumReportMerge,storage=window.ColosseumReportStorage;
 if(!media||!merge||!storage)throw Error("Recargá Restore para usar la sincronización.");
 const root=await folder(FOLDER,null,true),source=await readManifest(root);
 const remote=new Map((source?.manifest.records||[]).map(report=>[report.id,report]));
 const {reportIds,markers:localMarkers}=await storage.readIndex(),localIds=new Set(reportIds);
 const driveMarkers=storage.deletionMap(source?.manifest.reportDeletions);
 const markers=storage.deletionMap([...driveMarkers.values(),...localMarkers.values()]);
 const driveMarkersChanged=[...markers.values()].some(marker=>driveMarkers.get(marker.id)?.deletedAt!==marker.deletedAt);
 const records=new Map(remote),plans=[];
 const counts={newLocal:0,newDrive:0,localUpdates:0,driveUpdates:0,deletedLocal:0,deletedDrive:0,photos:0,pending:0};
 let photos,inventory,index=0;
 const ids=new Set([...remote.keys(),...localIds]);
 for(const id of ids){
  status("Comparando reportes "+(++index)+"/"+ids.size+"…");
  const current=localIds.has(id)?await readLocal(id):null,drive=remote.get(id),marker=markers.get(id);
  const local=current&&!storage.isDeleted(current,marker)?current:null;
  const activeDrive=drive&&!storage.isDeleted(drive,marker)?drive:null;
  if(drive&&!activeDrive&&!local){
   records.delete(id);
   counts.deletedDrive++;
  }
  if(!local&&!activeDrive)continue;
  const part=current?await media.split([current]):null;
  const shaped=part?.manifest.records[0];
  const plan=local&&activeDrive?merge.combine(shaped,activeDrive):{
   report:activeDrive?media.cloneReport(activeDrive):shaped,
   toLocal:!local,toDrive:!activeDrive
  };
  if(!plan.toDrive&&!plan.toLocal)continue;
  try{
   const references=photoRefs(plan.report,media);
   const existingPhotos=new Map((part?.files||[]).map(file=>[file.sha256,file]));
   if(references.size){
    if(!photos)photos=await folder(PHOTO_FOLDER,root,true);
    if(!inventory)inventory=await photoInventory(photos);
    const fileIds=new Map();
    for(const [sha,ref] of references){
     const done=await preparePhoto(ref,photos,inventory,existingPhotos.get(sha),plan.toLocal,root+":"+sha);
     counts.photos+=done.uploaded+done.downloaded;
     fileIds.set(sha,done.id);
    }
    for(const {owner,key} of media.slots(plan.report)){
     if(media.isRef(owner[key]))owner[key]={...owner[key],fileId:fileIds.get(owner[key].sha256)};
    }
   }
  }catch(error){
   if(!connected())throw error;
   counts.pending++;
   console.warn("Reporte pendiente por fotos",id,error);
   continue;
  }
  if(plan.toDrive){
   records.set(id,plan.report);
   counts[drive?"driveUpdates":"newDrive"]++;
  }
  if(plan.toLocal)plans.push({id,report:plan.report,original:shaped?JSON.stringify(shaped):undefined,existed:Boolean(current)});
 }
 const folders=mergeFolders(source?.manifest.folderPreferences,localFolders());
 let verifiedRemote=source;
 if(counts.newDrive||counts.driveUpdates||counts.deletedDrive||driveMarkersChanged){
  status("Guardando copia de seguridad y publicando cambios en Drive…");
  const all=[...records.values()],filenames=new Set();
  for(const report of all)for(const {owner,key} of media.slots(report))if(media.isRef(owner[key]))filenames.add(owner[key].filename);
  const manifest={format:media.format,version:media.version,database:DB,store:STORE,
   ...source?.manifest,createdAt:new Date().toISOString(),records:all,photoCount:filenames.size,folderPreferences:folders};
  if(markers.size)manifest.reportDeletions=[...markers.values()];
  await publishManifest(root,source,manifest);
  verifiedRemote=null;
 }
 // Confirm the remote source before applying a Drive deletion locally.
 if(verifiedRemote&&[...markers.values()].some(marker=>localMarkers.get(marker.id)?.deletedAt!==marker.deletedAt)){
  const latest=await readManifest(root);
  if(latest?.id!==verifiedRemote.id||latest?.version!==verifiedRemote.version)throw Error("Drive cambió mientras se sincronizaba. Volvé a tocar Sincronizar.");
 }
 for(const plan of plans){
  status("Aplicando cambios al dispositivo…");
  const current=await readLocal(plan.id);
  const part=current?await media.split([current]):null;
  const currentShape=part?JSON.stringify(part.manifest.records[0]):undefined;
  if(currentShape!==plan.original){counts.pending++;continue;}
  const existingPhotos=new Map((part?.files||[]).map(file=>[file.sha256,file.blob]));
  const ready=media.cloneReport(plan.report);
  try{
   for(const {owner,key} of media.slots(ready)){
    const ref=owner[key];if(!media.isRef(ref))continue;
    const blob=existingPhotos.get(ref.sha256)||await cachedPhoto(root+":"+ref.sha256);
    if(!blob)throw Error("Una foto aún no está disponible en el dispositivo.");
    owner[key]=photoData(await checkPhoto(blob,ref),ref.mime);
   }
   if(current)await cacheOp("readwrite",store=>store.put(current,"report-backup:"+plan.id));
   const written=await replaceLocal(JSON.stringify(current),ready);
   if(written)counts[plan.existed?"localUpdates":"newLocal"]++;
   else counts.pending++;
  }catch(error){
   counts.pending++;
   console.warn("Reporte pendiente en el dispositivo",plan.id,error);
  }
 }
 for(const marker of markers.values()){
  if(localMarkers.get(marker.id)?.deletedAt===marker.deletedAt&&!localIds.has(marker.id))continue;
  try{
   const current=await readLocal(marker.id);
   if(current&&storage.isDeleted(current,marker)){
    await cacheOp("readwrite",store=>store.put(current,"report-backup:"+marker.id));
   }
   if(await storage.applyMarker(marker))counts.deletedLocal++;
  }catch(error){
   counts.pending++;
   console.warn("Borrado pendiente en el dispositivo",marker.id,error);
  }
 }
 try{localStorage.setItem(folderPrefsKey,JSON.stringify(folders));}catch{}
 if((counts.newLocal||counts.localUpdates||counts.deletedLocal)&&typeof window.renderHistory==="function"){
  try{await window.renderHistory();}catch(error){console.warn("No se pudo refrescar el historial",error);}
 }
 return counts;
}
async function sync(){
 if(!connected()||busy)return;
 busy=true;
 buttons();
 const key="colosseumTransferPending_V1";
 try{
  try{localStorage.setItem(key,"sync");}catch{}
  await keepAwake();
  const result=await synchronize();
  const counts="Nuevos en el dispositivo: "+result.newLocal+" · Nuevos en Drive: "+result.newDrive+
   " · Actualizados en el dispositivo: "+result.localUpdates+" · Actualizados en Drive: "+result.driveUpdates+
   " · Eliminados en el dispositivo: "+result.deletedLocal+" · Eliminados en Drive: "+result.deletedDrive+
   " · Fotos transferidas: "+result.photos;
  const summary=result.pending?counts+" · Reportes pendientes: "+result.pending:counts;
  status(summary);
  alert("Sincronización con Drive\n"+summary);
  if(!result.pending){try{localStorage.removeItem(key);}catch{}}
 }catch(e){
  status("Sincronización interrumpida: "+e.message);
  alert("Google Drive: "+e.message+"\nPodés retomar con Sincronizar.");
 }finally{
  busy=false;
  try{await wake?.release();}catch{}
  wake=null;
  buttons();
 }
}
window.ColosseumDrive=Object.freeze({connected});
function init(){
 restoreSession();
 try{if(localStorage.getItem("colosseumTransferPending_V1"))status("Hay una transferencia pendiente. Conectá Drive y tocá Sincronizar para retomar.");}catch{}
 const connect=$("driveConnectBtn");if(!connect)return;
 const syncButton=$("syncDatabaseBtn");
 if(syncButton)syncButton.onclick=sync;
 document.addEventListener("visibilitychange",buttons);
 connect.onclick=()=>{
  if(connected()){
   if(token&&window.google?.accounts?.oauth2)google.accounts.oauth2.revoke(token,()=>{});
   token=null;expires=0;clearSession();
   status("Sesión desconectada. Los datos locales siguen intactos.");buttons();
  }else{
   try{auth();client.requestAccessToken({prompt:"consent"});}catch(e){status(e.message);}
  }
 };
 buttons();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();
