/* Merge independent edits to the same report without treating omissions as removals. */
(() => {
 "use strict";
 const key=(...parts)=>JSON.stringify(parts);
 const groups=["fields","photos","work","centering"];
 const scalars=["clientFolder","lotFolder","budgetManualOverride","finalManualOverride"];
 const empty=value=>value===undefined||value===null||value==="";
 const time=value=>Date.parse(value)||0;
 const captureKey=value=>value?.sha256&&value.filename?{sha256:value.sha256}:value;

 function canonical(value){
  value=captureKey(value);
  if(empty(value))return null;
  if(Array.isArray(value))return value.map(canonical);
  if(typeof value==="object")return Object.fromEntries(Object.keys(value).sort().map(name=>[name,canonical(value[name])]));
  return value;
 }
 const compare=value=>JSON.stringify(canonical(value));

 function parts(report){
  const values=new Map(),details=new Map();
  function add(path,value){values.set(key(...path),value);}
  for(const group of groups)for(const [name,value] of Object.entries(report[group]||{}))add([group,name],value);
  for(const side of ["before","after"])for(const [name,value] of Object.entries(report.ratings?.[side]||{}))add(["ratings",side,name],value);
  for(const name of scalars)if(name in report)add([name],report[name]);
  for(const [i,detail] of (report.restorationDetails||[]).entries()){
   if(!detail)continue;
   const id=detail.id||"legacy-"+i;
   if(details.has(id))throw Error("El reporte tiene detalles con identificadores repetidos.");
   details.set(id,detail);
   add(["restorationDetails",id],true);
   for(const [name,value] of Object.entries(detail))if(name!=="id")add(["restorationDetails",id,name],value);
  }
  return {report,values,details,entries:report.editDates?.entries||{}};
 }
 function legacyDefault(side,value,path){
  if(value!==0||path[0]!=="ratings"||path[1]!=="after")return false;
  const r=side.report;
  return !Object.values(r.ratings?.after||{}).some(Boolean);
 }
 function candidate(side,name,path){
  const value=side.values.get(name),entry=side.entries[name],at=time(entry?.at);
  if(at&&entry.cleared===true&&empty(value))return {value,entry,at};
  if(empty(value)||(!at&&legacyDefault(side,value,path)))return null;
  return {value,entry:at?entry:null,at:at||time(side.report.updatedAt)||time(side.report.createdAt)};
 }
 function choose(local,remote){
  if(!local||!remote)return local||remote;
  if(compare(local.value)===compare(remote.value)){
   const reliability=entry=>entry?(entry.estimated?1:2):0;
   const difference=reliability(local.entry)-reliability(remote.entry);
   if(difference)return difference>0?local:remote;
  }
  if(local.at!==remote.at)return local.at>remote.at?local:remote;
  if(Boolean(local.entry)!==Boolean(remote.entry))return local.entry?local:remote;
  const a=compare([local.value,local.entry]),b=compare([remote.value,remote.entry]);
  return a>b?local:remote;
 }
 function comparable(report){
  const data={...report};
  delete data.createdAt;delete data.updatedAt;
  for(const group of groups)data[group]=Object.fromEntries(Object.entries(data[group]||{}).filter(([,value])=>!empty(value)));
  data.ratings={before:data.ratings?.before||{},after:data.ratings?.after||{}};
  for(const name of scalars)if(empty(data[name]))delete data[name];
  data.restorationDetails=(data.restorationDetails||[]).map((detail,i)=>({
   ...Object.fromEntries(Object.entries(detail).filter(([,value])=>!empty(value))),id:detail.id||"legacy-"+i
  }));
  return compare(data);
 }
 function combine(local,remote){
  const a=parts(local),b=parts(remote),result={...local,...remote};
  const entries={},estimates={},details=new Map();
  for(const group of groups)result[group]={...local[group],...remote[group]};
  result.ratings={before:{...local.ratings?.before,...remote.ratings?.before},after:{...local.ratings?.after,...remote.ratings?.after}};
  for(const id of new Set([...b.details.keys(),...a.details.keys()]))details.set(id,{id});
  const paths=new Set([...a.values.keys(),...b.values.keys(),...Object.keys(a.entries),...Object.keys(b.entries)]);
  for(const name of paths){
   let path;
   try{path=JSON.parse(name);}catch{continue;}
   if(!Array.isArray(path)||!path.length||path.some(k=>typeof k!=="string"||["__proto__","constructor","prototype"].includes(k)))continue;
   const first=candidate(a,name,path),second=candidate(b,name,path);
   const selected=choose(first,second);
   if(!selected)continue;
   if(selected.entry)entries[name]=selected.entry;
   else if(selected.at)estimates[name]={at:new Date(selected.at).toISOString(),estimated:true};
   let value=selected.entry?.cleared?null:selected.value;
   if(value?.sha256&&value.sha256===second?.value?.sha256)value=second.value;
   const [group,item,field]=path;
   if(scalars.includes(group)&&path.length===1)result[group]=value;
   else if(groups.includes(group)&&path.length===2)result[group][item]=value;
   else if(group==="ratings"&&path.length===3&&["before","after"].includes(item))result.ratings[item][field]=value;
   else if(group==="restorationDetails"&&item){
    if(path.length===2&&selected.entry?.cleared){
     // A newer edit to the detail can restore it after an older deletion.
     const newer=[...new Set([...a.values.keys(),...b.values.keys()])].some(k=>{
      if(!k.startsWith(key(group,item).slice(0,-1)+","))return false;
      const detailPath=JSON.parse(k);
      const edit=choose(candidate(a,k,detailPath),candidate(b,k,detailPath));
      return edit?.entry&&!edit.entry.estimated&&edit.at>selected.at&&!empty(edit.value);
     });
     if(!newer)details.delete(item);
     else delete entries[name];
    }
    if(path.length===3&&details.has(item))details.get(item)[field]=value;
   }
  }
  result.restorationDetails=[...details.values()];
  if(Object.keys(entries).length)result.editDates={version:1,entries};
  else delete result.editDates;
  const toLocal=comparable(result)!==comparable(local),toDrive=comparable(result)!==comparable(remote);
  if(toLocal||toDrive){
   // Keep the source time of legacy values when creating a combined report.
   result.editDates={version:1,entries:{...estimates,...entries}};
   const latest=Math.max(time(local.updatedAt),time(remote.updatedAt),time(local.createdAt),time(remote.createdAt));
   if(latest)result.updatedAt=new Date(latest).toISOString();
   result.createdAt=[local.createdAt,remote.createdAt].filter(Boolean).sort()[0]||result.createdAt;
  }
  return {report:result,toLocal:comparable(result)!==comparable(local),toDrive:comparable(result)!==comparable(remote)};
 }
 window.ColosseumReportMerge=Object.freeze({combine,comparable});
})();
