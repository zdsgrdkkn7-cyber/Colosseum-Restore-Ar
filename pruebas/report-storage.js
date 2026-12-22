/* Additive IndexedDB upgrade. Existing reports and photos keep their original store. */
(() => {
 "use strict";
 const DB="colosseumRestoration_PRUEBAS", REPORTS="reports", DELETIONS="reportDeletions";
 const time=value=>Date.parse(value)||0;

 function open(){
  return new Promise((resolve,reject)=>{
   const request=indexedDB.open(DB,2);
   request.onupgradeneeded=()=>{
    const db=request.result;
    for(const store of [REPORTS,DELETIONS]){
     if(!db.objectStoreNames.contains(store))db.createObjectStore(store,{keyPath:"id"});
    }
   };
   let blocked=false;
   request.onblocked=()=>{
    blocked=true;
    reject(Error("Cerrá las otras pestañas de Restore y volvé a abrir la app."));
   };
   request.onerror=()=>reject(request.error||Error("No se pudo abrir la base"));
   request.onsuccess=()=>{
    const db=request.result;
    db.onversionchange=()=>db.close();
    if(blocked)db.close();
    else resolve(db);
   };
  });
 }
 function transaction(db,stores,mode,run){
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(stores,mode);
   tx.oncomplete=resolve;
   tx.onabort=()=>reject(tx.error||Error("Operación interrumpida"));
   try{run(tx);}catch(error){reject(error);tx.abort();}
  });
 }
 function reportTime(report){
  let latest=Math.max(time(report?.createdAt),time(report?.updatedAt));
  for(const edit of Object.values(report?.editDates?.entries||{})){
   if(!edit?.estimated)latest=Math.max(latest,time(edit?.at));
  }
  return latest;
 }
 function isDeleted(report,marker){
  return Boolean(marker&&time(marker.deletedAt)>=reportTime(report));
 }
 function deletionMap(entries=[]){
  if(!Array.isArray(entries))throw Error("Registro de borrados incompatible.");
  const markers=new Map();
  for(const marker of entries){
   if(!marker||((typeof marker.id!=="string"||!marker.id)&&!Number.isFinite(marker.id))||
      typeof marker.deletedAt!=="string"||!time(marker.deletedAt))throw Error("Marca de borrado inválida.");
   const prior=markers.get(marker.id);
   if(!prior||time(marker.deletedAt)>time(prior.deletedAt))markers.set(marker.id,{id:marker.id,deletedAt:marker.deletedAt});
  }
  return markers;
 }
 async function readIndex(){
  const db=await open();
  let reportIds,entries;
  try{
   await transaction(db,[REPORTS,DELETIONS],"readonly",tx=>{
    const ids=tx.objectStore(REPORTS).getAllKeys(),markers=tx.objectStore(DELETIONS).getAll();
    ids.onsuccess=()=>{reportIds=ids.result;};
    markers.onsuccess=()=>{entries=markers.result;};
   });
   return {reportIds,markers:deletionMap(entries)};
  }finally{db.close();}
 }
 async function deleteLocal(id){
  const db=await open();
  let removed=0;
  try{
   await transaction(db,[REPORTS,DELETIONS],"readwrite",tx=>{
    const reports=tx.objectStore(REPORTS),marks=tx.objectStore(DELETIONS);
    const now=Date.now(),cursor=id===undefined?reports.openCursor():reports.openCursor(id);
    cursor.onsuccess=()=>{
     const row=cursor.result;
     if(!row)return;
     const previous=marks.get(row.primaryKey);
     previous.onsuccess=()=>{
      const deletedAt=new Date(Math.max(now,reportTime(row.value)+1,time(previous.result?.deletedAt)+1)).toISOString();
      marks.put({id:row.primaryKey,deletedAt});
      row.delete();
      removed++;
      row.continue();
     };
    };
   });
   return removed;
  }finally{db.close();}
 }
 async function applyMarker(marker){
  const db=await open();
  let removed=false;
  try{
   await transaction(db,[REPORTS,DELETIONS],"readwrite",tx=>{
    const reports=tx.objectStore(REPORTS),marks=tx.objectStore(DELETIONS);
    const old=marks.get(marker.id);
    old.onsuccess=()=>{
     const current=time(old.result?.deletedAt)>time(marker.deletedAt)?old.result:marker;
     if(current!==old.result&&old.result?.deletedAt!==marker.deletedAt)marks.put(marker);
     const report=reports.get(marker.id);
     report.onsuccess=()=>{
      if(report.result&&isDeleted(report.result,current)){reports.delete(marker.id);removed=true;}
     };
    };
   });
   return removed;
  }finally{db.close();}
 }
 window.ColosseumReportStorage=Object.freeze({open,transaction,reportTime,isDeleted,deletionMap,readIndex,deleteLocal,applyMarker,DELETIONS});
})();
