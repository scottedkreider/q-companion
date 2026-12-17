(function(root){
 "use strict";
 const A=root.QCAccount;
 let verified=null, identity=null, running=null, timer=null, generation=0, note="", checking=false, switching=false, retryDelay=1000;
 let onScope=()=>{},onChange=()=>{};
 const notify=()=>{try{onChange();}catch{}};
 function setNote(v){note=v;notify();}
 function cancel(){generation++;clearTimeout(timer);timer=null;}
 function schedule(delay=300){
   clearTimeout(timer);timer=null;
   if(!verified||verified.id!==A.scope()||!navigator.onLine)return;
   try{if(!A.read(verified.id).sync.enabled||!A.pending(verified.id).length)return;}catch(e){setNote(e.message);return;}
   timer=setTimeout(()=>{timer=null;void flush();},delay);
 }
 async function request(owner,path="",method="GET",body){
   if(!verified||verified.id!==owner||A.scope()!==owner)throw Error("Sign in to this account first.");
   const token=await identity.token(owner);
   if(!verified||verified.id!==owner||A.scope()!==owner)throw Error("Account changed.");
   const headers={Authorization:"Bearer "+token,"X-QC-Owner":owner};
   const options={method,headers,cache:"no-store"};
   if(body!==undefined){headers["Content-Type"]="application/json";options.body=JSON.stringify(body);}
   const r=await fetch("/api/games"+path,options);
   let data;try{data=await r.json();}catch{throw Error("Cloud service unavailable.");}
   if(r.status===401){if(verified?.id===owner && A.scope()===owner){verified=null;cancel();identity.clearToken?.();setNote("Sign in again to resume cloud backup.");}throw Error("Sign in again to resume cloud backup.");}
   if(!r.ok&&r.status!==409){const err=Error(data.error||"Cloud request failed.");err.status=r.status;throw err;}
   return data;
 }
 async function flush(){
   if(running)return running;
   const owner=verified?.id, epoch=generation;
   if(!owner||owner!==A.scope()||!navigator.onLine)return;
   const process=async()=>{
     try{
       while(epoch===generation&&verified?.id===owner&&A.scope()===owner&&A.read(owner).sync.enabled){
         const sent=A.pending(owner)[0];if(!sent)break;
         let result;
         try{root.QCArchive.encode({schemaVersion:1,games:[sent.game]},root.QCArchive.MAX_BYTES);}
         catch{A.acknowledge(owner,sent,{status:"invalid"});notify();continue;}
         try{result=await request(owner,"","POST",sent);}
         catch(e){if(e.status===400||e.status===413){A.acknowledge(owner,sent,{status:"invalid"});notify();continue;}throw e;}
         if(!["saved","unchanged","conflict","deleted","limit"].includes(result.status))throw Error("Unexpected cloud response.");
         A.acknowledge(owner,sent,result);retryDelay=1000;if(verified?.id===owner&&A.scope()===owner){note="";notify();}
       }
     }catch(e){if(epoch===generation){retryDelay=Math.min(60000,retryDelay*2);setNote(e.message||"Backup unavailable; local games retained.");}}
   };
   running=(navigator.locks?.request?navigator.locks.request("qc-backup:"+owner,process):process());
   try{await running;}finally{running=null;notify();schedule(note?retryDelay:500);}
 }
 function resumeScope(){
   if(switching||!verified||A.scope()===verified.id)return;
   switching=true;
   try{if(onScope(verified.id)!==false){note="";schedule(100);}}
   catch(e){setNote(e.message||"Could not switch local archive.");}
   finally{switching=false;}
 }
 async function refresh(){
   if(checking||switching||!identity?.available||A.guestMode())return;
   checking=true;const epoch=generation;
   try{
     const user=await identity.session();
     if(epoch!==generation)return;
     if(user){
       if(verified?.id!==user.id){cancel();identity.clearToken?.();}
       verified=user;note="";resumeScope();schedule(100);
     }else{
       verified=null;cancel();identity.clearToken?.();note=A.scope()?"Session expired. Local account games remain available; sign in again to back up.":"";
     }
   }catch(e){if(epoch===generation){verified=null;cancel();identity.clearToken?.();note="Cloud sign-in unavailable. Local play remains available.";}}
   finally{checking=false;notify();}
 }
 function init(options){
   onScope=options.onScope;onChange=options.onChange;
   const ready=()=>{identity=root.QCIdentity;void refresh();};
   if(root.QCIdentity)ready();else root.addEventListener("qc-identity-ready",ready,{once:true});
   root.addEventListener("online",()=>{void refresh();schedule(200);});
   root.addEventListener("offline",notify);
   root.addEventListener("pageshow",()=>{void refresh();schedule(200);});
   document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"){void refresh();schedule(200);}});
   root.addEventListener("storage",event=>{
     if(event.key==="q-companion.localAccount.v1"){cancel();verified=null;setNote("Account changed in another tab. Reload to continue safely.");}
     else if(event.key===A.key("q-companion.gameArchive.v1")){notify();schedule(500);}
   });
 }
 async function signIn(){if(!identity?.available)throw Error("Cloud sign-in is not available here.");A.setGuestMode(false);await identity.signIn();await refresh();}
 async function signOut(){cancel();const old=verified;verified=null;switching=true;identity?.clearToken?.();try{await identity?.signOut();A.setGuestMode(true);onScope("");note="";}catch(e){verified=old;throw e;}finally{switching=false;notify();}}
 function guest(){cancel();verified=null;identity?.clearToken?.();A.setGuestMode(true);onScope("");note="";notify();}
 async function list(owner){
   const records=[];let cursor="";
   for(let i=0;i<102;i++){
     const data=await request(owner,"?cursor="+encodeURIComponent(cursor));
     if(!Array.isArray(data.records))throw Error("Invalid cloud response.");
     records.push(...data.records);
     if(!data.next)return records;
     if(data.next===cursor)throw Error("Invalid cloud pagination.");
     cursor=data.next;
   }
   throw Error("Cloud library exceeds restore limit.");
 }
 function status(){
   const owner=A.scope();
   if(!owner)return {label:verified?"Signed in — account will open when you return to the menu":checking?"Checking sign-in…":"Playing locally",available:!!identity?.available,signedIn:false,localAccount:false,note};
   try{
     const d=A.read(owner), pending=A.pending(owner).length, blocked=Object.values(d.sync.records).filter(m=>m.blocked&&!m.localOnly).length;
     const signedIn=verified?.id===owner;
     const localOnly=Object.values(d.sync.records).filter(m=>m.localOnly).length;
     const label=!signedIn?"Local account history — sign in to back up":!d.sync.enabled?"Cloud backup paused":!navigator.onLine?"Offline — games saved locally":blocked?blocked+" games need attention":pending?pending+" games pending backup":"All local changes backed up";
     return {label:label+(localOnly?" · "+localOnly+" kept local only":""),note,available:!!identity?.available,signedIn,localAccount:true,name:signedIn?verified.name:"",enabled:d.sync.enabled,pending,blocked,lastBackup:d.sync.lastBackup};
   }catch(e){return {label:"Local archive needs attention",note:e.message,available:!!identity?.available,signedIn:verified?.id===owner,localAccount:true};}
 }
 root.QCBackup={init,status,signIn,signOut,guest,schedule,flush,request,list,refresh,notify,resumeScope,
  enable(copy){const owner=A.scope();if(verified?.id!==owner)throw Error("Sign in first.");const result=A.enable(owner,copy);notify();schedule(100);return result;},
  disable(){cancel();A.disable(A.scope());notify();},
  async remove(id,base){const owner=A.scope();cancel();A.disable(owner);if(running)await running;
    const result=await request(owner,"","DELETE",{id,baseRevision:base,confirm:id===null?"delete-all-cloud-games":"delete-cloud-game"});
    if(result.status==="conflict")throw Error("Cloud game changed. Refresh cloud history before deleting.");
    if(result.status!=="deleted"&&result.status!=="missing")throw Error("Cloud deletion not confirmed.");
    A.blockDeleted(owner,id);notify();return result;}
 };
})(window);
