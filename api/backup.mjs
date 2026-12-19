import { createBackupHandler } from "../server/backup-handler.mjs";
import { createBackupStore } from "../server/backup-store.mjs";
import { createIdentityVerifier } from "../server/identity.mjs";

let handler;
function route(request) {
  const { NEON_AUTH_BASE_URL, NEON_AUTH_JWKS_URL, QC_HYBRID_DATABASE_URL } = process.env;
  if (!NEON_AUTH_BASE_URL || !NEON_AUTH_JWKS_URL || !QC_HYBRID_DATABASE_URL) {
    return Response.json({ error: "Cloud backup is not configured." }, {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
  handler ??= createBackupHandler({
    identify: createIdentityVerifier(NEON_AUTH_BASE_URL, NEON_AUTH_JWKS_URL),
    getStore: () => createBackupStore(QC_HYBRID_DATABASE_URL),
  });
  return handler(request);
}

export const GET = route;
export const PUT = route;
export const POST = route;
export const PATCH = route;
export const DELETE = route;
