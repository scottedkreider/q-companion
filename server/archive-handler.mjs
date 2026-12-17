import { createHash, timingSafeEqual } from "node:crypto";
import archiveFormat from "../archive-format.js";

const OWNER = "owner";
const reply = (data, status = 200) => Response.json(data, {
  status, headers: { "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" }
});
const hash = value => createHash("sha256").update(value).digest();
function authorized(request, secret) {
  const value = request.headers.get("authorization") || "";
  return typeof secret === "string" && secret.length >= 32 && value.length <= 512 &&
    timingSafeEqual(hash(value), hash("Bearer " + secret));
}
export function createHandler({ getStore, getSecret, owner = OWNER }) {
  return async function handle(request) {
    if (!["GET", "POST"].includes(request.method)) return reply({ error: "Method not allowed." }, 405);
    const secret = getSecret();
    if (!secret || secret.length < 32) return reply({ error: "Cloud backup is not configured." }, 503);
    if (!authorized(request, secret)) return reply({ error: "Invalid private access key." }, 401);
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    if (origin && origin !== url.origin) return reply({ error: "Cross-origin request rejected." }, 403);
    try {
      if (request.method === "GET") {
        const id = url.searchParams.get("id");
        const store = await getStore();
        if (id === null) return reply({ backups: await store.list(owner) });
        if (!/^[1-9][0-9]{0,17}$/.test(id)) return reply({ error: "Invalid backup ID." }, 400);
        const result = await store.get(owner, id);
        if (!result) return reply({ error: "Backup not found." }, 404);
        return reply({ archive: archiveFormat.validate(result.archive), createdAt: result.createdAt });
      }
      if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return reply({ error: "JSON required." }, 415);
      if (Number(request.headers.get("content-length")) > archiveFormat.MAX_BYTES) return reply({ error: "Archive too large." }, 413);
      let value;
      try {
        const body = await request.text();
        if (new TextEncoder().encode(body).length > archiveFormat.MAX_BYTES) return reply({ error: "Archive too large." }, 413);
        value = archiveFormat.parse(body, archiveFormat.MAX_BYTES);
        if (!value.games.length) return reply({ error: "No saved games to back up." }, 400);
      } catch { return reply({ error: "Invalid or unsupported game archive." }, 400); }
      const store = await getStore();
      const result = await store.save(owner, value);
      if (result.limit) return reply({ error: "Backup limit reached. Export your history and contact the owner." }, 409);
      return reply(result, result.unchanged ? 200 : 201);
    } catch {
      return reply({ error: "Cloud backup unavailable. Your local games have not changed." }, 503);
    }
  };
}
