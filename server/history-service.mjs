import format from "../history-format.js";

const pageSize = 30;
const responseHeaders = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };

export function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { ...responseHeaders, ...headers } });
}

const failure = (code, status) => json({ error: code }, status);

function encodeCursor(record) {
  return Buffer.from(JSON.stringify([record.createdAt, record.id])).toString("base64url");
}

function decodeCursor(cursor) {
  if (cursor === null) return null;
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(cursor)) throw new Error("Invalid cursor");
  const [createdAt, id] = JSON.parse(Buffer.from(cursor, "base64url").toString());
  if (typeof createdAt !== "string" || !Number.isFinite(Date.parse(createdAt)) || !format.uuid.test(id)) {
    throw new Error("Invalid cursor");
  }
  return { createdAt, id };
}

async function readGame(request) {
  const length = Number(request.headers.get("content-length"));
  if (length > format.maxGameBytes) return { error: failure("game_too_large", 413) };
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json" || !request.body) {
    return { error: failure("json_required", 415) };
  }
  const chunks = [];
  const reader = request.body.getReader();
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > format.maxGameBytes) {
      await reader.cancel();
      return { error: failure("game_too_large", 413) };
    }
    chunks.push(value);
  }
  try {
    const envelope = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (envelope?.schemaVersion !== 1) return { error: failure("unsupported_schema", 422) };
    const game = format.validateGame(envelope.game);
    return game.status === "finished" ? { game } : { error: failure("finished_game_required", 422) };
  } catch {
    return { error: failure("invalid_game", 422) };
  }
}

const withGame = (record, status) => json({
  id: record.id,
  revision: record.revision,
  updatedAt: record.updatedAt,
  schemaVersion: 1,
  game: record.snapshot,
}, status, { etag: `"${record.revision}"` });

export async function historyService(request, { repository, identity, origin, id, sessionOnly }) {
  const method = request.method;
  if (!["GET", "PUT", "DELETE"].includes(method) || (method !== "GET" && (!id || sessionOnly))) {
    return failure("method_not_allowed", 405);
  }
  if (method !== "GET" && request.headers.get("origin") !== origin) return failure("invalid_origin", 403);
  if (id && !format.uuid.test(id)) return failure("invalid_game_id", 400);
  const principal = await identity(request);
  if (!principal) return failure("sign_in_required", 401);
  if (!principal.allowed) return failure("not_invited", 403);
  const library = await repository.resolveLibrary(principal);
  if (!library) return failure("not_invited", 403);
  if (sessionOnly) return json({ signedIn: true });

  if (method === "GET" && !id) {
    let cursor;
    try {
      cursor = decodeCursor(new URL(request.url).searchParams.get("cursor"));
    } catch {
      return failure("invalid_cursor", 400);
    }
    const rows = await repository.list(library, cursor, pageSize + 1);
    const items = rows.slice(0, pageSize);
    return json({ items, nextCursor: rows.length > pageSize ? encodeCursor(items.at(-1)) : null });
  }
  if (method === "GET") {
    const record = await repository.get(library, id);
    return record ? withGame(record, 200) : failure("not_found", 404);
  }

  const ifMatch = request.headers.get("if-match");
  const revision = /^"[1-9]\d{0,8}"$/.test(ifMatch ?? "") ? Number(ifMatch.slice(1, -1)) : null;
  const ifNoneMatch = request.headers.get("if-none-match");
  const create = method === "PUT" && !ifMatch && ifNoneMatch === "*";
  if (!create && (revision === null || ifNoneMatch !== null)) return failure("revision_required", 428);

  if (method === "DELETE") {
    if (await repository.remove(library, id, revision)) return new Response(null, { status: 204, headers: responseHeaders });
    return (await repository.get(library, id)) ? failure("history_changed", 412) : failure("not_found", 404);
  }

  const { game, error } = await readGame(request);
  if (error) return error;
  if (await format.cloudId(game) !== id) return failure("game_id_mismatch", 422);
  const record = create
    ? await repository.create(library, id, game)
    : await repository.update(library, id, revision, game);
  if (record) return withGame(record, create ? 201 : 200);

  const current = await repository.get(library, id);
  return current && format.sameGame(current.snapshot, game)
    ? withGame(current, 200)
    : failure(current ? "history_changed" : "backup_unavailable", 412);
}
