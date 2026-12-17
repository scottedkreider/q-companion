(function(root){
 "use strict";
 const A=root.QCArchive, C=root.QCAccount, B=root.QCBackup;
 const markup='<details class="panel stack" data-archive-tools><summary>Backup &amp; restore</summary>'+
 '<p class="muted">Only saved games are backed up. Active games and preferences stay on this device.</p>'+
 '<div class="button-row"><button type="button" class="ghost" data-export>Export JSON</button><button type="button" class="ghost" data-import>Import JSON</button></div>'+
 '<input type="file" data-file accept=".json,application/json" hidden><div data-cloud-account></div>'+
 '<div data-cloud-library hidden class="stack"><p class="muted">Cloud games — restore does not overwrite different local copies.</p><select data-cloud-game aria-label="Cloud game"></select>'+
 '<div class="button-row"><button type="button" class="ghost" data-restore>Restore all</button><button type="button" class="ghost" data-versions>Previous versions</button></div>'+
 '<select data-version-list aria-label="Previous version" hidden></select><button type="button" class="ghost" data-recover-version hidden>Restore version as a copy</button>'+
 '<button type="button" class="danger" data-remove>Delete selected cloud game</button><button type="button" class="danger" data-remove-all>Delete entire cloud library</button></div>'+
 '<div data-conflicts hidden class="stack"><p class="muted">Conflicts and local-only copies</p><select data-conflict aria-label="Conflicting local game"></select><button type="button" class="ghost" data-resolve>Resolve selected conflict</button></div>'+
 '<p class="muted" data-status role="status"></p></details>';
 const summary='<div class="panel stack" data-cloud-account></div>';
 const el=(node,selector)=>node.querySelector(selector);
 function button(parent,label,action,cls="ghost"){const b=document.createElement("button");b.type="button";b.className=cls;b.textContent=label;b.addEventListener("click",action);parent.appendChild(b);return b;}
 function line(parent,text){const p=document.createElement("p");p.className="muted";p.textContent=text;parent.appendChild(p);return p;}
 function refresh(){
   const s=B.status();
   document.querySelectorAll("[data-cloud-account]").forEach(node=>{
     node.replaceChildren();line(node,s.label+(s.name?" · "+s.name:""));
     if(s.lastBackup)line(node,"Last confirmed backup: "+new Date(s.lastBackup).toLocaleString());
     if(s.note)line(node,s.note);
     const run=fn=>async()=>{try{await fn();refresh();}catch(e){line(node,e.message||"Cloud action failed.");}};
     if(!s.signedIn){if(s.available)button(node,"Sign in with Google",run(()=>B.signIn()));if(s.localAccount)button(node,"Switch to guest on this device",run(()=>B.guest()));}
     else{
       if(!s.enabled){
         let count=0;try{count=C.read("").games.length;}catch{line(node,"Guest archive could not be read. Existing data has not been changed.");}
         if(count)button(node,"Enable backup & copy "+count+" guest games",run(()=>{if(root.confirm("Copy guest games into this account and enable automatic backup? Guest originals stay on this device.")){B.enable(true);root.dispatchEvent(new Event("qc-archive-refresh"));}}));
         button(node,"Enable backup without copying guest games",run(()=>{if(root.confirm("Enable automatic backup for games in this account?")){B.enable(false);root.dispatchEvent(new Event("qc-archive-refresh"));}}));
       }else{
         button(node,"Back Up Now",run(()=>{C.retryLimits(C.scope());return B.flush();}));
         button(node,"Pause automatic backup",run(()=>B.disable()));
       }
       if(node.closest("[data-archive-tools]"))button(node,"View cloud games",()=>node.dispatchEvent(new Event("qc-load-cloud",{bubbles:true})));
       button(node,"Sign out",run(()=>B.signOut()));
     }
   });
   document.querySelectorAll("[data-archive-tools]").forEach(panel=>{
     const region=el(panel,"[data-conflicts]"),select=el(panel,"[data-conflict]");
     if(!s.localAccount||!s.signedIn){region.hidden=true;el(panel,"[data-cloud-library]").hidden=true;return;}
     let data;try{data=C.read();}catch{region.hidden=true;return;}const old=select.value;select.replaceChildren();
     for(const g of data.games){const m=data.sync.records[C.tag(g.id)];if(m?.blocked){const o=document.createElement("option");o.value=g.id;o.textContent=g.title+" — "+(m.localOnly?"local only":m.blocked);select.appendChild(o);}}
     if([...select.options].some(o=>o.value===old))select.value=old;
     region.hidden=!select.options.length;
   });
 }
 function bind(panel,options){
   if(!panel)return;
   const status=el(panel,"[data-status]"),file=el(panel,"[data-file]"),list=el(panel,"[data-cloud-game]"),library=el(panel,"[data-cloud-library]"),versions=el(panel,"[data-version-list]");
   let records=[],busy=false;
   const show=v=>{status.textContent=v;};
   async function run(fn){
     if(busy)return;
     busy=true;try{await fn();}catch(e){show(e.message||"Operation failed.");}finally{busy=false;refresh();}
   }
   const owner=()=>C.scope();
   const archive=()=>({schemaVersion:1,games:C.read().games});
   function check(captured){if(!panel.isConnected||owner()!==captured)throw Error("Account or screen changed. Retry from Game History.");}
   function changed(message){options.onRestored(message);}
   function fill(){list.replaceChildren();for(const rec of records){const option=document.createElement("option");option.value=rec.id;option.textContent=rec.game.title+" · revision "+rec.revision;list.appendChild(option);}library.hidden=false;versions.hidden=true;el(panel,"[data-recover-version]").hidden=true;}
   panel.addEventListener("qc-load-cloud",()=>run(async()=>{const id=owner();show("Loading cloud games…");records=await B.list(id);check(id);fill();show(records.length+" cloud games found.");}));
   el(panel,"[data-export]").addEventListener("click",()=>run(async()=>{
     const url=URL.createObjectURL(new Blob([A.encode(archive())],{type:"application/json"})),link=document.createElement("a");
     link.href=url;link.download="q-companion-history-"+new Date().toISOString().slice(0,10)+".json";document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);show("Local archive exported.");
   }));
   el(panel,"[data-import]").addEventListener("click",()=>file.click());
   file.addEventListener("change",()=>run(async()=>{const id=owner(),selected=file.files?.[0];file.value="";if(!selected)return;
     if(selected.size>A.MAX_LOCAL_BYTES)throw Error("Archive too large.");const incoming=A.parse(await selected.text());check(id);
     const m=A.merge(archive(),incoming);if(!root.confirm("Import "+m.added+" games? "+m.conflicts+" conflicting local copies stay unchanged."))return;
     C.saveGames(m.archive.games,id);B.schedule();changed(m.added+" games imported; "+m.conflicts+" conflicts kept locally.");
   }));
   el(panel,"[data-restore]").addEventListener("click",()=>run(async()=>{
     const id=owner();records=await B.list(id);check(id);if(!root.confirm("Restore "+records.length+" cloud games? Different local copies are preserved."))return;
     const m=C.restore(id,records);changed(m.added+" restored, "+m.unchanged+" unchanged, "+m.conflicts+" conflicts.");B.schedule();
   }));
   el(panel,"[data-versions]").addEventListener("click",()=>run(async()=>{
     const id=owner(),game=list.value;if(!game)return;const data=await B.request(id,"?id="+encodeURIComponent(game)+"&versions=1");check(id);
     versions.replaceChildren();for(const v of data.versions){const o=document.createElement("option");o.value=String(v.revision);o.textContent="Revision "+v.revision+" · "+new Date(v.createdAt).toLocaleString();versions.appendChild(o);}
     versions.hidden=!versions.options.length;el(panel,"[data-recover-version]").hidden=versions.hidden;show(versions.hidden?"No previous versions.":"Recover an older version as a new local game.");
   }));
   list.addEventListener("change",()=>{versions.hidden=true;el(panel,"[data-recover-version]").hidden=true;});
   el(panel,"[data-recover-version]").addEventListener("click",()=>run(async()=>{
     const id=owner(),game=list.value,rev=versions.value;if(!game||!rev)return;const rec=await B.request(id,"?id="+encodeURIComponent(game)+"&revision="+encodeURIComponent(rev));check(id);
     if(!root.confirm("Restore this version as a separate local game? It will not overwrite the current version."))return;
     C.saveGames([...C.read(id).games,{...rec.game,id:crypto.randomUUID(),title:rec.game.title+" (revision "+rev+")"}],id);B.schedule();changed("Previous version restored as a copy.");
   }));
   el(panel,"[data-resolve]").addEventListener("click",()=>run(async()=>{
     const id=owner(),game=el(panel,"[data-conflict]").value;if(!game)return;
     const m=C.read(id).sync.records[C.tag(game)];if(m?.blocked==="limit"||m?.blocked==="invalid"){show("Export your local history; this game exceeds a cloud limit or needs repair.");return;}
     let remote=null;try{remote=await B.request(id,"?id="+encodeURIComponent(game));}catch(e){if(e.status!==404)throw e;}
     check(id);
     if(!root.confirm(remote?"Keep your local edit as a separate copy and restore the cloud version?":"Keep this deleted cloud game locally and create a new copy for backup?"))return;
     C.resolve(id,game,remote,"copy",crypto.randomUUID());B.schedule();changed("Local copy preserved. Cloud version restored if available.");
   }));
   el(panel,"[data-remove]").addEventListener("click",()=>run(async()=>{
     const rec=records.find(r=>r.id===list.value);if(!rec)return;
     if(!root.confirm("Permanently delete this cloud game's current and previous versions? Local copies remain. Automatic backup on this device will pause."))return;
     const id=owner();await B.remove(rec.id,rec.revision);check(id);records=await B.list(id);check(id);fill();show("Cloud game deleted. Local history retained; backup paused.");
   }));
   el(panel,"[data-remove-all]").addEventListener("click",()=>run(async()=>{
     if(!root.confirm("Delete ALL your cloud games and their previous versions? Local copies remain."))return;
     if(!root.confirm("Confirm permanent cloud-library deletion. Backups will pause on this device; other authorized devices may still upload new games."))return;
     const id=owner();await B.remove(null,0);check(id);records=[];fill();show("Cloud library deleted; local history retained.");
   }));
   refresh();
 }
 root.QCCloud={markup,summary,bind,refresh};
})(window);
