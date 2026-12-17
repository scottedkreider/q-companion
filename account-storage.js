(function(root,factory){
 const value=factory(root);
 if(typeof module==="object"&&module.exports)module.exports=factory;
 else root.QCAccount=value;
})(typeof window!=="undefined"?window:globalThis,function(root){
 "use strict";
 const storage=()=>root.localStorage;
 const MARKER="q-companion.localAccount.v1";
 const GUEST_MODE="q-companion.localGuestMode.v1";
 const ARCHIVE="q-companion.gameArchive.v1";
 const GUEST="";
 let scope="";
 try{scope=storage().getItem(MARKER)||GUEST;}catch{}
 const key=(base,owner=scope)=>owner?base+".account."+encodeURIComponent(owner):base;
 const tag=id=>"g:"+id;
 const empty=()=>({schemaVersion:1,games:[],sync:{enabled:false,records:{},lastBackup:null}});
 function read(owner=scope){
   const raw=storage().getItem(key(ARCHIVE,owner));
   if(!raw)return empty();
   const data=JSON.parse(raw);
   if(data.schemaVersion!==1||!Array.isArray(data.games))throw Error("Local archive format unreadable. Export or recover before replacing it.");
   return { ...data,sync:{...empty().sync,...(data.sync||{}),records:{...(data.sync?.records||{})}} };
 }
 function write(owner,data){
   storage().setItem(key(ARCHIVE,owner),JSON.stringify({...data,savedAt:new Date().toISOString()}));
 }
 function update(owner,fn){
   const data=read(owner), result=fn(data);
   write(owner,data);
   return result;
 }
 function setScope(owner){
   const next=owner||GUEST;
   if(next)storage().setItem(MARKER,next);else storage().removeItem(MARKER);
   scope=next;
 }
 function saveGames(games,owner=scope){
   return update(owner,data=>{
     const old=new Map(data.games.map(g=>[g.id,g]));
     const next=new Set(games.map(g=>g.id));
     for(const k of Object.keys(data.sync.records)){if(!next.has(k.slice(2)))delete data.sync.records[k];}
     if(owner){
       for(const g of games){
         const before=old.get(g.id), m=data.sync.records[tag(g.id)]||{revision:0,dirty:true};
         if(!before||root.QCArchive.canonical(before)!==root.QCArchive.canonical(g)){
           data.sync.records[tag(g.id)]={...m,dirty:true};
         }else if(!data.sync.records[tag(g.id)])data.sync.records[tag(g.id)]=m;
       }
     }
     data.games=games;
   });
 }
 function enable(owner,copyGuest){
   if(!owner)throw Error("Sign in first.");
   const guests=copyGuest?read(GUEST).games:[];
   return update(owner,data=>{
     const merged=root.QCArchive.merge({schemaVersion:1,games:data.games},{schemaVersion:1,games:guests});
     data.games=merged.archive.games;data.sync.enabled=true;
     for(const g of data.games)if(!data.sync.records[tag(g.id)])data.sync.records[tag(g.id)]={revision:0,dirty:true};
     return merged;
   });
 }
 function disable(owner){update(owner,data=>{data.sync.enabled=false;});}
 function pending(owner){const data=read(owner);return data.games.filter(g=>data.sync.records[tag(g.id)]?.dirty&&!data.sync.records[tag(g.id)]?.blocked).map(g=>({game:g,baseRevision:data.sync.records[tag(g.id)]?.revision||0}));}
 function acknowledge(owner,sent,result){
   return update(owner,data=>{
     const current=data.games.find(g=>g.id===sent.game.id);
     if(!current)return;
     const k=tag(current.id),m=data.sync.records[k]||{revision:0};
     if(result.status==="saved"||result.status==="unchanged"){
       if(result.revision<(m.revision||0))return;
       data.sync.records[k]={revision:result.revision,dirty:root.QCArchive.canonical(current)!==root.QCArchive.canonical(sent.game)};
       data.sync.lastBackup=new Date().toISOString();
     }else if(["conflict","deleted","limit","invalid"].includes(result.status)){
       data.sync.records[k]={...m,dirty:true,blocked:result.status,remoteRevision:result.revision??null};
     }
   });
 }
 function restore(owner,records){
   return update(owner,data=>{
     const byId=new Map(data.games.map(g=>[g.id,g]));
     let added=0,unchanged=0,conflicts=0;
     for(const rec of records){
       root.QCArchive.validate({schemaVersion:1,games:[rec.game]});
       if(rec.id!==rec.game.id||!Number.isInteger(rec.revision)||rec.revision<1)throw Error("Invalid cloud record.");
       const local=byId.get(rec.id),k=tag(rec.id),m=data.sync.records[k]||{revision:0};
       if(!local){data.games.push(rec.game);byId.set(rec.id,rec.game);data.sync.records[k]={revision:rec.revision,dirty:false};added++;}
       else if(root.QCArchive.canonical(local)===root.QCArchive.canonical(rec.game)){
         data.sync.records[k]={revision:rec.revision,dirty:false};unchanged++;
       }else{
         data.sync.records[k]={...m,dirty:true,blocked:"conflict",remoteRevision:rec.revision};conflicts++;
       }
     }
     return {added,unchanged,conflicts};
   });
 }
 function resolve(owner,id,remote,mode,newId){
   return update(owner,data=>{
     const i=data.games.findIndex(g=>g.id===id);if(i<0)throw Error("Local game not found.");
     const local=data.games[i],k=tag(id);
     if(mode==="copy"){
       const copy={...local,id:newId,title:local.title+" (local copy)",updatedAt:new Date().toISOString()};
       if(data.games.some(g=>g.id===newId))throw Error("Copy ID collision.");
       data.games.push(copy);data.sync.records[tag(newId)]={revision:0,dirty:true};
     }
     if(remote){
       root.QCArchive.validate({schemaVersion:1,games:[remote.game]});
       if(remote.id!==id||remote.game.id!==id)throw Error("Mismatched cloud game.");
       data.games[i]=remote.game;data.sync.records[k]={revision:remote.revision,dirty:false};
     }else{
       data.sync.records[k]={...(data.sync.records[k]||{}),dirty:false,blocked:"deleted",localOnly:true};
     }
   });
 }
 function blockDeleted(owner,id){
   return update(owner,data=>{
     for(const g of data.games)if(id===null||g.id===id)data.sync.records[tag(g.id)]={...(data.sync.records[tag(g.id)]||{}),dirty:false,blocked:"deleted",localOnly:true};
     if(id===null)data.sync.enabled=false;
   });
 }
 function retryLimits(owner){update(owner,data=>{for(const m of Object.values(data.sync.records))if(m.blocked==="limit"||m.blocked==="invalid")delete m.blocked;});}
 function guestMode(){try{return storage().getItem(GUEST_MODE)==="1";}catch{return false;}}
 function setGuestMode(value){if(value)storage().setItem(GUEST_MODE,"1");else storage().removeItem(GUEST_MODE);}
 return {key,scope:()=>scope,setScope,read,write,saveGames,enable,disable,pending,acknowledge,restore,resolve,blockDeleted,retryLimits,tag,guestMode,setGuestMode};
});
