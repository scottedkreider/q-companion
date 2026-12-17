import assert from "node:assert/strict";
import { createServer } from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";
import QC from "../core.js";

const server=createServer(async(req,res)=>{
 try{
  const name=new URL(req.url,"http://localhost").pathname.slice(1)||"index.html";
  if(!/^[\w.-]+$/.test(name))return res.writeHead(404).end();
  const data=await fs.readFile(path.join(process.cwd(),"public",name));
  res.writeHead(200,{"Content-Type":name.endsWith(".html")?"text/html":name.endsWith(".js")?"application/javascript":name.endsWith(".css")?"text/css":"application/octet-stream"});res.end(data);
 }catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const base="http://127.0.0.1:"+server.address().port;
const browser=await chromium.launch({channel:"chrome",headless:true,args:["--no-sandbox"]});
const records=new Map();
let writes=0;
const now="2026-05-03T12:00:00.000Z";
const fixture=QC.makeGameSnapshot({...QC.createInitialState(),playerCount:2,players:QC.makeDefaultPlayers(2,["A","B"]),gameStartedAt:now,gameOver:true},{now,title:"Guest fixture",notes:"",id:"guest-fixture"});
const mockIdentity=`window.QCIdentity={available:true,
 async session(){const id=sessionStorage.getItem("test-id");return id?{id,name:"Test "+id}:null},
 async signIn(){sessionStorage.setItem("test-id",sessionStorage.getItem("next-id")||"A")},
 async signOut(){sessionStorage.removeItem("test-id")},
 async token(id){if(sessionStorage.getItem("test-id")!==id)throw Error("Wrong account");return "mock-"+id},
 clearToken(){}};
 window.dispatchEvent(new Event("qc-identity-ready"));`;
async function context(seed=false,account=null){
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 await ctx.addInitScript(({fixture,seed,account})=>{
   if(seed&&!localStorage.getItem("q-companion.gameArchive.v1"))localStorage.setItem("q-companion.gameArchive.v1",JSON.stringify({schemaVersion:1,games:[fixture]}));
   if(account&&!sessionStorage.getItem("test-id")&&!sessionStorage.getItem("initialised")){sessionStorage.setItem("test-id",account);sessionStorage.setItem("initialised","1");}
 },{fixture,seed,account});
 await ctx.route("**/auth-bundle.js",route=>route.fulfill({status:200,contentType:"application/javascript",body:mockIdentity}));
 await ctx.route("**/api/games**",async route=>{
  const req=route.request(),owner=req.headers()["x-qc-owner"],url=new URL(req.url());
  const respond=(status,data)=>route.fulfill({status,contentType:"application/json",body:JSON.stringify(data)});
  if(!owner||req.headers().authorization!=="Bearer mock-"+owner)return respond(401,{error:"Unauthorized"});
  const key=id=>owner+":"+id;
  if(req.method()==="POST"){
   const {game,baseRevision}=req.postDataJSON(),old=records.get(key(game.id));
   if(old&&JSON.stringify(old.game)===JSON.stringify(game))return respond(200,{status:"unchanged",revision:old.revision});
   if((old?.revision||0)!==baseRevision)return respond(409,{status:"conflict",revision:old?.revision||0});
   const revision=baseRevision+1;records.set(key(game.id),{id:game.id,game,revision,owner});writes++;return respond(201,{status:"saved",revision});
  }
  if(url.searchParams.has("id")){const r=records.get(key(url.searchParams.get("id")));return respond(r?200:404,r||{error:"Not found"});}
  return respond(200,{records:[...records.values()].filter(r=>r.owner===owner),next:null});
 });
 const page=await ctx.newPage(),errors=[];
 page.on("pageerror",e=>errors.push(e.message));page.on("dialog",dialog=>dialog.accept());
 await page.goto(base);
 return {ctx,page,errors};
}
const click=(page,name)=>page.getByRole("button",{name,exact:true}).click();
const visible=(page,selector)=>page.locator(selector).waitFor({state:"visible",timeout:10000});
const until=async(fn)=>{for(let i=0;i<150;i++){if(fn())return;await new Promise(r=>setTimeout(r,100));}throw Error("Expected backup did not arrive");};
async function finishGame(page) {
 await click(page,"Start Game");
 await page.locator("[data-count='2']").click();
 await click(page,"Continue");
 await click(page,"Start Play");
 await page.locator("[data-digit='5']").click();
 await page.locator("[data-action='enter']").click();
 await page.locator("[data-action='arm-end-game']").click();
 await page.locator("[data-action='confirm-end-game']").click();
}

try{
 const guest=await context();
 const saving=guest.page.getByLabel("Game Saving");
 assert.equal(await saving.inputValue(),"saveAll");
 await finishGame(guest.page);
 assert.equal(await guest.page.evaluate(()=>QCAccount.read().games.length),1);
 await guest.page.locator("[data-action='main-menu']").click();
 await saving.selectOption("sessionless");
 await finishGame(guest.page);
 assert.equal(await guest.page.evaluate(()=>QCAccount.read().games.length),1);
 await click(guest.page,"Save Game");
 assert.equal(await guest.page.evaluate(()=>QCAccount.read().games.length),2);
 await guest.page.locator("[data-action='main-menu']").click();
 await click(guest.page,"Sign in with Google");
 await guest.page.getByRole("button",{name:"Sign out",exact:true}).waitFor();
 assert.equal(await saving.count(),0);
 await finishGame(guest.page);
 assert.equal(await guest.page.evaluate(()=>QCAccount.read().games.length),1);
 assert.equal(writes,0);
 await guest.page.locator("[data-action='main-menu']").click();
 await click(guest.page,"Sign out");
 assert.equal(await saving.inputValue(),"sessionless");
 assert.equal(await guest.page.evaluate(()=>QCAccount.read().games.length),2);
 assert.deepEqual(guest.errors,[]);
 await guest.ctx.close();

 const {ctx,page,errors}=await context(true);
 await visible(page,"[data-action='start']");
 await page.getByRole("button",{name:"Sign in with Google",exact:true}).waitFor();
 await click(page,"Game History");await visible(page,"[data-history-id='guest-fixture']");
 assert.equal(writes,0);
 await click(page,"Start Screen");
 await click(page,"Sign in with Google");
 await page.getByRole("button",{name:"Enable backup & copy 1 guest games",exact:true}).waitFor();
 assert.equal(writes,0);
 await click(page,"Enable backup & copy 1 guest games");await until(()=>records.has("A:guest-fixture"));
 await click(page,"Game History");await visible(page,"[data-history-id='guest-fixture']");
 await ctx.setOffline(true);
 await page.locator("[data-history-id='guest-fixture']").click();await click(page,"Edit Notes");await page.locator("#history-notes").fill("Offline edit");await click(page,"Update Notes");
 assert.equal(records.get("A:guest-fixture").game.notes,"");
 assert.equal(await page.evaluate(()=>QCAccount.pending("A").length),1);
 await ctx.setOffline(false);await until(()=>records.get("A:guest-fixture").game.notes==="Offline edit");
 await click(page,"Back to History");await click(page,"Start Screen");
 const countBefore=records.size;
 await finishGame(page);
 await click(page,"Edit Notes");await page.locator("#game-notes").fill("Played in mobile browser");await click(page,"Save Notes");
 await until(()=>records.size===countBefore+1&&Array.from(records.values()).some(r=>r.game.notes==="Played in mobile browser"));
 const current=Array.from(records.values()).find(r=>r.game.notes==="Played in mobile browser");assert.equal(current.game.turnHistory[0].turnTotal,5);
 await page.reload();
 await visible(page,"[data-action='history']");
 assert.equal(await page.evaluate(()=>QCAccount.scope()),"A");
 // Second independent browser: sign in as A, enable backups, restore only after explicit action.
 const second=await context(false,"A");
 await second.page.getByRole("button",{name:"Enable backup without copying guest games",exact:true}).waitFor();
 await click(second.page,"Enable backup without copying guest games");await click(second.page,"Game History");
 assert.equal(await second.page.locator("[data-history-id]").count(),0);
 await second.page.locator("[data-archive-tools] summary").click();
 await click(second.page,"View cloud games");await visible(second.page,"[data-cloud-library]");
 await click(second.page,"Restore all");await visible(second.page,"[data-history-id='guest-fixture']");
 assert.equal(await second.page.locator("[data-history-id]").count(),2);
 // Guest and different account remain separated in same browser.
 await click(second.page,"Start Screen");await click(second.page,"Sign out");
 await second.page.evaluate(()=>sessionStorage.setItem("next-id","B"));
 await click(second.page,"Sign in with Google");await second.page.getByRole("button",{name:"Enable backup without copying guest games",exact:true}).waitFor();
 await click(second.page,"Game History");assert.equal(await second.page.locator("[data-history-id]").count(),0);
 assert.equal(await second.page.evaluate(()=>QCAccount.pending("B").length),0);
 assert.deepEqual(errors,[]);assert.deepEqual(second.errors,[]);
 await second.ctx.close();await ctx.close();
 console.log("PASS: mobile Chromium gameplay, guest consent, offline edits and retry, session reload, manual restore on second browser, account switching.");
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
