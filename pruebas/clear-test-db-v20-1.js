/* Rev20.1 — Borrado explícito de los reportes de este dispositivo. */
(()=>{
"use strict";
function init(){
 const btn=document.getElementById("clearTestDatabaseBtn");if(!btn)return;
 btn.addEventListener("click",async()=>{
  if(!confirm("Se borrarán todos los reportes, fotos, carpetas y el borrador guardados en este dispositivo. Al sincronizar, el borrado se aplicará también a esos reportes en Drive.\n\n¿Continuar?"))return;
  const typed=prompt("Para confirmar, escribí BORRAR BASE:");
  if(typed!=="BORRAR BASE"){alert("Borrado cancelado.");return;}
  btn.disabled=true;
  try{
   await window.ColosseumReportStorage.deleteLocal();
   localStorage.removeItem("colosseumFolders_PRUEBAS_V1");
   localStorage.removeItem("cr_draft_PRUEBAS");
   alert("Base local vaciada. El borrado de esos reportes se aplicará al sincronizar.");
   location.reload();
  }catch(e){alert("No se pudo borrar la base: "+e.message);btn.disabled=false;}
 });
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();
