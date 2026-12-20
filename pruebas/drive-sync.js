/* Colosseum Rev20.9 — respaldo manual en Drive, base local móvil; respaldo en carpeta OFICIAL.
   Publica el manifiesto AL FINAL; no sobrescribe reportes locales.
   Recupera reportes y fotos directamente en IndexedDB, con confirmaciones. */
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
  el.disabled=busy;
  el.title=active?(id==="exportDatabaseBtn"?"Subir base a Google Drive":"Recuperar base desde Google Drive"):(id==="exportDatabaseBtn"?"Exportar ZIP al dispositivo":"Importar ZIP o JSON del dispositivo");
 }
}
function auth(){if(!window.google?.accounts?.oauth2)throw Error("No cargó Google Identity Services");if(client)return;client=google.accounts.oauth2.initTokenClient({client_id:CLIENT_ID,scope:SCOPE,callback:r=>{if(r.error){status("Autorización fallida: "+r.error);return;}token=r.access_token;expires=Date.now()+(Number(r.expires_in)||3600)*1000;saveSession();status("Conectado. Podés subir o recuperar un respaldo OFICIAL.");buttons();}});}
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
async function savePhoto(key,blob){try{await cacheOp("readwrite",s=>s.put(blob,key));}catch{}}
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
async function readLocal(keysOnly){
 const db=await new Promise((resolve,reject)=>{
  const request=indexedDB.open(DB,1);
  request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE,{keyPath:"id"});};
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
 });
 try{
  return await new Promise((resolve,reject)=>{
   const tx=db.transaction(STORE,"readonly"),store=tx.objectStore(STORE);
   const request=keysOnly?store.getAllKeys():store.getAll();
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
async function upload(){
 const reports=await readLocal(false);
 reportIds(reports);
 if(!reports.length)throw Error("La base local está vacía.");
 status("Buscando carpeta de Drive…");
 const root=await folder(FOLDER,null,true);
 const initial=await readManifest(root);
 const pending=reports.filter(report=>!initial?.ids.has(report.id));
 if(!pending.length){status("Drive ya contiene todos los reportes locales.");return;}
 if(!confirm("Agregar "+pending.length+" reportes nuevos a Google Drive OFICIAL?"))return;
 const photos=await folder(PHOTO_FOLDER,root,true);
 const inventory=new Set();let page="";
 do{
  const url="https://www.googleapis.com/drive/v3/files?q="+q("'"+photos+"' in parents and trashed = false")+"&fields="+q("nextPageToken,files(name)")+"&page_size=1000"+(page?"&pageToken="+q(page):"");
  const result=await (await api(url)).json();
  for(const file of result.files||[])inventory.add(file.name);
  page=result.nextPageToken||"";
 }while(page);
 const media=ColosseumMediaV201, prepared=[];
 let uploaded=0;
 for(const [index,report] of pending.entries()){
  status("Preparando reporte "+(index+1)+"/"+pending.length+"…");
  const part=await media.split([report]);
  prepared.push(part.manifest.records[0]);
  for(const file of part.files){
   if(inventory.has(file.filename))continue;
   for(let attempt=0;;attempt++){
    try{await uploadBlob(file.filename,file.blob,file.mime,photos);uploaded++;break;}
    catch(e){if(attempt>=3||!connected()||/HTTP 4(?!29)/.test(e.message))throw e;await pause(1000*2**attempt);if((await list(photos,file.filename)).length)break;}
   }
   inventory.add(file.filename);
  }
 }
 // Merge against the latest remote copy after uploading the photos.
 const latest=await readManifest(root);
 if(initial&&(!latest||initial.id!==latest.id||[...initial.ids].some(id=>!latest.ids.has(id))))throw Error("La base de Drive cambió durante la carga. Reintentá la exportación.");
 const additions=prepared.filter(report=>!latest?.ids.has(report.id));
 if(!additions.length){status("Drive ya contiene todos los reportes locales.");return;}
 const newReferences={format:media.format,version:media.version,records:additions};
 if(!media.verify(newReferences,[...inventory].map(filename=>({filename}))).ok)throw Error("Faltan fotos de los reportes nuevos.");
 let localFolders=null;
 try{localFolders=JSON.parse(localStorage.getItem("colosseumFolders_PRUEBAS_V1")||"null");}catch{}
 const records=[...(latest?.manifest.records||[]),...additions];
 const filenames=new Set();
 for(const report of records)for(const {owner,key} of media.slots(report))if(media.isRef(owner[key]))filenames.add(owner[key].filename);
 const manifest={format:media.format,version:media.version,database:DB,store:STORE,...latest?.manifest,createdAt:new Date().toISOString(),records,photoCount:filenames.size,folderPreferences:mergeFolders(latest?.manifest.folderPreferences,localFolders)};
 status("Publicando database.json…");
 let etag=null;
 if(latest){
  const response=await api("https://www.googleapis.com/drive/v3/files/"+latest.id+"?fields=version");
  const check=await response.json();
  if(!latest.version||check.version!==latest.version)throw Error("Drive cambió antes de publicar. Reintentá la exportación.");
  etag=response.headers.get("etag");
 }
 const id=await uploadBlob(MANIFEST,new Blob([JSON.stringify(manifest)],{type:"application/json"}),"application/json",root,latest?.id,etag);
 const saved=await readManifest(root),savedById=new Map((saved?.manifest.records||[]).map(report=>[report.id,JSON.stringify(report)]));
 if(saved?.id!==id||records.some(report=>savedById.get(report.id)!==JSON.stringify(report)))throw Error("No se pudo verificar la base publicada en Drive.");
 status("Agregados a Drive: "+additions.length+" reportes · "+uploaded+" fotos nuevas.");
}
async function download(){
 status("Consultando database.json…");
 const root=await folder(FOLDER,null,false);
 const source=await readManifest(root);
 if(!source)throw Error("No se encontró database.json.");
 const {manifest}=source,{cloneReport,slots,isRef}=ColosseumMediaV201;
 const localIds=new Set(await readLocal(true));
 const pending=manifest.records.filter(report=>!localIds.has(report.id));
 const unchanged=manifest.records.length-pending.length;
 if(!pending.length){
  status("La base local ya contiene todos los reportes de Drive.");
  alert("La base local ya contiene todos los reportes de Drive.");
  return;
 }
 const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
 const photoCache=new Map(),missing=new Map();
 for(const record of pending)for(const {owner,key,path} of slots(record)){
  const ref=owner[key];if(!ref)continue;
  if(!isRef(ref)&&path.startsWith("restorationDetails.")&&typeof ref==="string"&&ref.startsWith("data:"))continue;
  if(!isRef(ref)||!/^[a-f0-9]{64}\.(jpg|png|webp|gif|bin)$/.test(ref.filename)||ref.filename.split(".")[0]!==ref.sha256)throw Error("Referencia de fotografía inválida.");
  missing.set(ref.filename,ref);
 }
 if(!confirm("RECUPERAR REPORTES NUEVOS DE DRIVE\n\nNuevos: "+pending.length+"\nYa existentes: "+unchanged+"\nFotos para recuperar: "+missing.size+"\n\n¿Continuar?"))return;
 const unavailable=new Map();
 if(missing.size){
  let photos=null;
  try{photos=await folder(PHOTO_FOLDER,root,false);}
  catch(e){status("No se encontró la carpeta photos; se recuperarán los reportes completos disponibles.");}
  let i=0;
  for(const [name,ref] of missing){
   status("Verificando fotografía "+(++i)+"/"+missing.size+"…");
   try{
    if(!photos)throw Error("Carpeta photos no disponible");
    let blob=await cachedPhoto(root+":"+ref.sha256);
    if(blob&&await hash(await blob.arrayBuffer())!==ref.sha256)blob=null;
    if(!blob){
    let found=await list(photos,name);
    if(!found.length){
     // Older imported manifests inserted a separator in the SHA-256 filename.
     // Original Drive photos use the unseparated 64-character digest.
     const extension=name.slice(name.lastIndexOf("."));
     const canonical=ref.sha256+extension;
     if(canonical!==name)found=await list(photos,canonical);
    }
    if(!found.length)throw Error("Archivo no encontrado (se probaron ambos formatos de nombre)");
    blob=await (await api("https://www.googleapis.com/drive/v3/files/"+found[0].id+"?alt=media")).blob();
    }
    const bytes=new Uint8Array(await blob.arrayBuffer());
    if(await hash(bytes)!==ref.sha256)throw Error("Verificación de integridad fallida");
    await savePhoto(root+":"+ref.sha256,blob);
    let binary="";for(let j=0;j<bytes.length;j+=8192)binary+=String.fromCharCode(...bytes.subarray(j,j+8192));
    photoCache.set(ref.sha256,"data:"+(ref.mime||"application/octet-stream")+";base64,"+btoa(binary));
   }catch(e){
    unavailable.set(name,e.message);
   }
  }
 }
 const skipped=[];
 const records=[];
 for(const original of pending){
  const absent=slots(original).map(({owner,key})=>owner[key]).filter(ref=>isRef(ref)&&!photoCache.has(ref.sha256));
  if(absent.length){
   skipped.push({id:original.id,client:original.clientName||original.client||original.customer||original.cliente||"",card:original.cardName||original.card||original.carta||"",files:absent.map(ref=>ref.filename)});
   continue; // Never import an incomplete report or overwrite existing local photos.
  }
  const record=cloneReport(original);
  for(const {owner,key} of slots(record)){
   const ref=owner[key];if(isRef(ref))owner[key]=photoCache.get(ref.sha256);
  }
  records.push(record);
 }
 status("Importando únicamente los cambios…");
 const added=records.length?await window.ColosseumImportRecords(records,manifest.folderPreferences):0;
 if(added===false)return;
 const recovered=typeof added==="number"?added:records.length;
 const summary="Recuperados: "+recovered+" reportes.\\nYa existentes: "+unchanged+".\\nPendientes por fotos: "+skipped.length+".";
 if(skipped.length){
  const details=skipped.map(item=>"• ID "+item.id+(item.client?" | "+item.client:"")+(item.card?" | "+item.card:"")+"\\n  "+item.files.join(", ")).join("\\n");
  console.warn("Colosseum: reportes pendientes por fotos en Drive",skipped);
  status("Recuperados "+recovered+"; pendientes por fotos "+skipped.length+". Revisá el detalle.");
  alert(summary+"\\n\\nReportes pendientes (no se modificaron):\\n"+details.slice(0,2200));
 }else{
  status("Recuperación completa: "+recovered+" reportes; "+unchanged+" ya existentes.");
  alert(summary);
 }
}
async function run(action){if(busy)return;busy=true;buttons();const key="colosseumTransferPending_V1";try{localStorage.setItem(key,action===upload?"export":"import");}catch{}try{await keepAwake();await action();try{localStorage.removeItem(key);}catch{}}catch(e){status("Interrumpido: "+e.message+" · Volvé a iniciar la transferencia para retomar.");alert("Google Drive: "+e.message+"\nPodés retomar desde el mismo botón.");}finally{busy=false;try{await wake?.release();}catch{}wake=null;buttons();}}
window.ColosseumDrive=Object.freeze({connected,upload:()=>run(upload),download:()=>run(download)});
function init(){
 restoreSession();
 try{const pending=localStorage.getItem("colosseumTransferPending_V1");if(pending)status("Transferencia anterior interrumpida. Reconectá si hace falta y tocá "+(pending==="export"?"EXPORTAR":"IMPORTAR")+" para retomar.");}catch{}
 const connect=$("driveConnectBtn");if(!connect)return;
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
