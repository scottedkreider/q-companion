import { createGamesHandler } from "../server/games-handler.mjs";
import { createIdentityVerifier } from "../server/identity.mjs";
import { createGameStore } from "../server/game-store.mjs";
let handler;
async function route(request) {
  if(!process.env.NEON_AUTH_BASE_URL || !process.env.NEON_AUTH_JWKS_URL || !process.env.QC_HYBRID_DATABASE_URL) return Response.json({error:"Cloud backup is not configured."},{status:503,headers:{"Cache-Control":"no-store"}});
  if(!handler) handler=createGamesHandler({identify:createIdentityVerifier(process.env.NEON_AUTH_BASE_URL,process.env.NEON_AUTH_JWKS_URL),getStore:()=>createGameStore(process.env.QC_HYBRID_DATABASE_URL)});
  return handler(request);
}
export const GET=route;
export const POST=route;
export const DELETE=route;
export const PUT=route;
