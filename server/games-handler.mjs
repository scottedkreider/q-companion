import archiveFormat from "../archive-format.js";
const reply = (data,status=200) => Response.json(data,{status,headers:{
  "Cache-Control":"no-store, private","X-Content-Type-Options":"nosniff"
}});
const validId=v=>typeof v==="string" && v.length>0 && v.length<=200;
const validRevision=v=>Number.isSafeInteger(v)&&v>=0&&v<2147483647;
const validGame=g=>archiveFormat.validate({schemaVersion:1,games:[g]}).games[0];

export function createGamesHandler({ identify, getStore }) {
  return async function handle(request) {
    const url=new URL(request.url), origin=request.headers.get("origin");
    if(origin && origin!==url.origin) return reply({error:"Cross-origin request rejected."},403);
    if(!["GET","POST","DELETE"].includes(request.method)) return reply({error:"Method not allowed."},405);
    let user;
    try { user=await identify(request); } catch { return reply({error:"Authentication unavailable."},503); }
    if(!user?.id) return reply({error:"Sign in again to access cloud history."},401);
    const owner=user.id;
    try {
      const store=await getStore();
      if(request.method==="GET") {
        const id=url.searchParams.get("id"), cursor=url.searchParams.get("cursor")||"";
        const rev=url.searchParams.get("revision");
        if(id!==null&&!validId(id) || cursor.length>200 || rev!==null&&(!/^[1-9][0-9]{0,9}$/.test(rev)||!validRevision(Number(rev)))) return reply({error:"Invalid record reference."},400);
        if(id===null) return reply(await store.list(owner,cursor));
        if(url.searchParams.get("versions")==="1") return reply({versions:await store.versions(owner,id)});
        const record=await store.get(owner,id,rev===null?null:Number(rev));
        if(!record||record.deleted) return reply({error:"Game not available."},404);
        validGame(record.game); return reply(record);
      }
      if(!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return reply({error:"JSON required."},415);
      if(Number(request.headers.get("content-length"))>archiveFormat.MAX_BYTES+1024) return reply({error:"Game too large."},413);
      let body;
      try { const raw=await request.text(); if(new TextEncoder().encode(raw).length>archiveFormat.MAX_BYTES+1024)return reply({error:"Game too large."},413); body=JSON.parse(raw); }
      catch {return reply({error:"Invalid request."},400);}
      if(!body || typeof body!=="object" || Array.isArray(body)) return reply({error:"Invalid request."},400);
      if(request.method==="DELETE") {
        const all=body.confirm==="delete-all-cloud-games" && body.id===null;
        if(!all && (body.confirm!=="delete-cloud-game"||!validId(body.id)||!validRevision(body.baseRevision)||body.baseRevision===0))return reply({error:"Explicit deletion confirmation required."},400);
        const result=await store.remove(owner,all?null:body.id,all?0:body.baseRevision);
        return reply(result,result.status==="conflict"?409:200);
      }
      if(!validRevision(body.baseRevision))return reply({error:"Invalid base revision."},400);
      let game;
      try { game=validGame(body.game); archiveFormat.encode({schemaVersion:1,games:[game]},archiveFormat.MAX_BYTES); }catch{return reply({error:"Invalid or oversized saved game."},400);}
      const result=await store.put(owner,game,body.baseRevision);
      return reply(result,["conflict","deleted","limit"].includes(result.status)?409:result.status==="saved"?201:200);
    }catch{return reply({error:"Cloud backup unavailable. Local games are unchanged."},503);}
  };
}
