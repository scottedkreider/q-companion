import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPair, SignJWT } from "jose";
import QC from "../core.js";
import A from "../archive-format.js";
import factory from "../account-storage.js";
import { createIdentityVerifier } from "../server/identity.mjs";
import { createGamesHandler } from "../server/games-handler.mjs";
const now="2026-05-03T12:00:00.000Z";
const state={...QC.createInitialState(),playerCount:2,players:QC.makeDefaultPlayers(2,["A","B"]),gameStartedAt:now,gameOver:true};
const game=QC.makeGameSnapshot(state,{now,title:"Game",notes:""});
const local=()=>{const map=new Map(),root={QCArchive:A,localStorage:{getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)}};return {root,map,account:factory(root)};};
test("guest history remains local until explicit account consent; account and queue are isolated",()=>{
 const {root,account}=local();account.saveGames([game]);account.setScope("A");assert.equal(account.read().games.length,0);
 account.enable("A",true);assert.equal(account.pending("A").length,1);assert.equal(account.read("").games.length,1);
 account.setScope("B");assert.equal(account.read().games.length,0);account.enable("B",false);assert.equal(account.pending("B").length,0);
 account.setScope("A");const reopened=factory(root);assert.equal(reopened.scope(),"A");assert.equal(reopened.pending("A").length,1);
});
test("acknowledgement never drops edit made while upload is in flight; local deletion does not queue cloud delete",()=>{
 const {account:a}=local();a.setScope("A");a.enable("A",false);a.saveGames([game]);const sent=a.pending("A")[0];
 a.saveGames([{...game,notes:"New"}]);a.acknowledge("A",sent,{status:"saved",revision:1});
 assert.equal(a.pending("A")[0].baseRevision,1);assert.equal(a.pending("A")[0].game.notes,"New");
 a.saveGames([]);assert.equal(a.pending("A").length,0);a.acknowledge("A",sent,{status:"saved",revision:1});assert.equal(a.read().games.length,0);
});
test("manual restore is additive, records revisions and preserves conflicting local copy",()=>{
 const {account:a}=local();a.setScope("A");a.enable("A",false);a.saveGames([game]);
 const second={...game,id:"other"};const r=a.restore("A",[{id:game.id,game:{...game,notes:"Cloud"},revision:2},{id:"other",game:second,revision:1}]);
 assert.deepEqual(r,{added:1,unchanged:0,conflicts:1});assert.equal(a.read().games[0].notes,"");assert.equal(a.pending("A").length,0);
 a.resolve("A",game.id,{id:game.id,game:{...game,notes:"Cloud"},revision:2},"copy","new-id");
 assert.equal(a.read().games.length,3);assert.equal(a.pending("A")[0].game.id,"new-id");assert.equal(a.read().games[0].notes,"Cloud");
});
test("cloud deletion pauses or blocks re-upload and leaves local data",()=>{
 const {account:a}=local();a.setScope("A");a.enable("A",false);a.saveGames([game]);a.blockDeleted("A",null);
 assert.equal(a.read().sync.enabled,false);assert.equal(a.read().games.length,1);assert.equal(a.read().sync.records[a.tag(game.id)].localOnly,true);a.enable("A",false);assert.equal(a.pending("A").length,0);
});
test("signed JWT must have correct issuer, audience, role, expiry, verified identity and expected owner",async()=>{
 const {privateKey,publicKey}=await generateKeyPair("EdDSA");
 const origin="https://auth.example.test";
 const identify=createIdentityVerifier(origin+"/db/auth",origin+"/jwks",{keys:publicKey});
 const sign=(payload={},issuer=origin,audience=origin,exp="15m")=>new SignJWT({role:"authenticated",emailVerified:true,...payload}).setProtectedHeader({alg:"EdDSA"}).setSubject("A").setIssuer(issuer).setAudience(audience).setIssuedAt().setExpirationTime(exp).sign(privateKey);
 const req=(token,expected="A")=>new Request("https://app.example.test/api/games",{headers:{authorization:"Bearer "+token,"x-qc-owner":expected}});
 assert.deepEqual(await identify(req(await sign())),{id:"A"});assert.equal(await identify(req(await sign(),"B")),null);
 for(const token of [await sign({role:"anonymous"}),await sign({emailVerified:false}),await sign({},"https://wrong.test"),await sign({},origin,"wrong"),await sign({},origin,origin,"-1m"),"forged"])assert.equal(await identify(req(token)),null);
});
test("API derives owner only from verified identity and rejects malformed mutations",async()=>{
 const rows=new Map();let actor="A";
 const store={list:async owner=>({records:[...rows.values()].filter(r=>r.owner===owner),next:null}),get:async(owner,id)=>rows.get(owner+":"+id),versions:async()=>[],put:async(owner,g,base)=>{const k=owner+":"+g.id,old=rows.get(k);if((old?.revision||0)!==base)return{status:"conflict",revision:old.revision};rows.set(k,{owner,id:g.id,game:g,revision:base+1});return{status:"saved",revision:base+1};},remove:async()=>({status:"deleted"})};
 const handle=createGamesHandler({identify:async()=>actor?{id:actor}:null,getStore:()=>store});
 const req=(method="GET",body,path="")=>new Request("https://app.test/api/games"+path,{method,headers:{"content-type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});
 assert.equal((await handle(req("POST",{owner:"B",game,baseRevision:0}))).status,201);actor="B";assert.equal((await (await handle(req())).json()).records.length,0);
 assert.equal((await handle(req("GET",null,"?id="+game.id))).status,404);
 assert.equal((await handle(req("POST",{game,baseRevision:-1}))).status,400);assert.equal((await handle(req("DELETE",{id:null}))).status,400);
 actor=null;assert.equal((await handle(req())).status,401);
});

test("explicit guest mode persists independently of account data",()=>{const {root,account:a}=local();a.setScope('A');a.enable('A',false);a.setGuestMode(true);a.setScope('');const reopened=factory(root);assert.equal(reopened.guestMode(),true);assert.equal(reopened.read('A').sync.enabled,true);reopened.setGuestMode(false);assert.equal(reopened.guestMode(),false);});
