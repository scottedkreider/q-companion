import assert from "node:assert/strict";
import QC from "../core.js";
import { createGameStore } from "../server/game-store.mjs";
import { neon } from "@neondatabase/serverless";
if(process.env.VERCEL_ENV==="preview"){
 if(!process.env.QC_HYBRID_DATABASE_URL||!process.env.NEON_AUTH_BASE_URL||!process.env.NEON_AUTH_JWKS_URL)throw Error("Hybrid preview configuration missing.");
 const store=createGameStore(process.env.QC_HYBRID_DATABASE_URL);
 const owner="__hybrid_smoke_a__",other="__hybrid_smoke_b__";
 const now="2026-05-03T12:00:00.000Z",state={...QC.createInitialState(),playerCount:2,players:QC.makeDefaultPlayers(2,["Synthetic A","Synthetic B"]),gameStartedAt:now,gameOver:true};
 const initial=QC.makeGameSnapshot(state,{now,title:"Hybrid smoke",notes:"",id:"hybrid-smoke-v1"});
 const edited={...initial,notes:"Edited"};
 let r=await store.put(owner,initial,0);
 if(r.status==="conflict"){const existing=await store.get(owner,initial.id,null);assert.deepEqual(existing.game,edited);}
 else{assert.ok(["saved","unchanged"].includes(r.status));r=await store.put(owner,edited,r.revision);assert.ok(["saved","unchanged"].includes(r.status));}
 const current=await store.get(owner,initial.id,null);assert.deepEqual(current.game,edited);assert.equal(current.revision,2);
 assert.equal((await store.put(owner,initial,1)).status,"conflict");
 assert.equal((await store.put(owner,edited,0)).status,"unchanged");
 assert.equal(await store.get(other,initial.id,null),null);assert.equal((await store.list(other)).records.length,0);
 assert.equal((await store.versions(owner,initial.id)).length,1);
 const raw=neon(process.env.QC_HYBRID_DATABASE_URL);
 const unscoped=await raw`SELECT count(*)::int AS n FROM qcloud.saved_games`;
 assert.equal(unscoped[0].n,0,"RLS must fail closed without an owner");
 const [,wrongOwner]=await raw.transaction([raw`SELECT set_config('qcloud.owner', ${other}, true)`,raw`SELECT count(*)::int AS n FROM qcloud.saved_games WHERE owner_id=${owner}`]);
 assert.equal(wrongOwner[0].n,0,"RLS must block cross-owner reads even without API predicate");
 const deletionOwner="__hybrid_smoke_delete__";
 const deletionGame={...initial,id:"hybrid-smoke-delete-v1"};
 let del=await store.get(deletionOwner,deletionGame.id,null);
 if(!del){await store.put(deletionOwner,deletionGame,0);del=await store.get(deletionOwner,deletionGame.id,null);}
 if(!del.deleted){await store.remove(deletionOwner,deletionGame.id,del.revision);del=await store.get(deletionOwner,deletionGame.id,null);}
 assert.equal(del.deleted,true);assert.equal(del.game,null);
 assert.equal((await store.put(deletionOwner,deletionGame,0)).status,"deleted");
 assert.equal((await store.versions(deletionOwner,deletionGame.id)).length,0);
 console.log("PASS: actual Neon isolated synthetic game creation, version retention, duplicate detection, stale-write rejection, RLS owner isolation and synthetic deletion tombstones.");
}
