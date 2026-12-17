import {
  NEON_AUTH_SESSION_COOKIE_NAME,
  handleAuthProxyRequest,
  processAuthMiddleware,
  resolveNeonAuthLogging,
} from "@neondatabase/auth/server";
import { json } from "./history-service.mjs";

const log = resolveNeonAuthLogging({ logLevel: "silent" });
const noStore = { "cache-control": "private, no-store", "referrer-policy": "no-referrer" };

function authRequest(request, destination, init = {}) {
  const headers = new Headers({
    origin: new URL(destination).origin,
    "x-neon-auth-proxy": "vercel",
  });
  const cookie = request.headers.get("cookie");
  if (cookie) headers.set("cookie", cookie);
  if (init.body) headers.set("content-type", "application/json");
  return new Request(destination, { ...init, headers });
}

function withCookies(response, headers = new Headers(noStore)) {
  for (const cookie of response.headers.getSetCookie()) headers.append("set-cookie", cookie);
  return headers;
}

export async function neonPrincipal(request, config) {
  const cookie = request.headers.get("cookie") ?? "";
  if (!cookie.split(";").some(value => value.trimStart().startsWith(`${NEON_AUTH_SESSION_COOKIE_NAME}=`))) {
    return null;
  }
  const response = await handleAuthProxyRequest({
    ...config,
    request: authRequest(request, `${config.origin}/api/q-account?disableCookieCache=true`),
    path: "get-session",
    log,
  });
  if (response.status >= 500) throw new Error("Identity provider unavailable.");
  if (!response.ok) return null;
  const data = await response.json();
  const user = data?.user;
  if (!data?.session || typeof user?.id !== "string" || !user.id) return null;
  return {
    issuer: config.baseUrl,
    subject: user.id,
    allowed: user.emailVerified === true && user.email?.trim().toLowerCase() === config.pilotEmail,
  };
}

export async function handleNeonAccount(request, config, action) {
  const callback = `${config.origin}/api/q-account?action=callback`;
  if (action === "callback" && request.method === "GET") {
    const incoming = new URL(request.url);
    const destination = new URL(callback);
    // Forward only the verifier expected by Neon. The final redirect drops it.
    const verifier = incoming.searchParams.get("neon_auth_session_verifier");
    if (verifier) destination.searchParams.set("neon_auth_session_verifier", verifier);
    const result = await processAuthMiddleware({
      ...config,
      request: authRequest(request, destination),
      pathname: destination.pathname,
      loginUrl: `${config.origin}/`,
      skipRoutes: [destination.pathname],
      log,
    });
    const outcome = result.action === "redirect_oauth" ? "return" : "error";
    const headers = new Headers({ ...noStore, location: `${config.origin}/?history=${outcome}` });
    for (const cookie of result.cookies ?? []) headers.append("set-cookie", cookie);
    return new Response(null, { status: 303, headers });
  }

  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (request.headers.get("origin") !== config.origin) return json({ error: "invalid_origin" }, 403);
  if (!["sign-in", "sign-out"].includes(action)) return json({ error: "not_found" }, 404);
  const signingIn = action === "sign-in";
  const response = await handleAuthProxyRequest({
    ...config,
    request: authRequest(request, callback, {
      method: "POST",
      body: JSON.stringify(signingIn ? { provider: "google", callbackURL: callback } : {}),
    }),
    path: signingIn ? "sign-in/social" : "sign-out",
    log,
  });
  if (!response.ok) return json({ error: "identity_unavailable" }, 503);
  if (!signingIn) return new Response(null, { status: 204, headers: withCookies(response) });

  const data = await response.json();
  const url = new URL(data.url);
  if (url.origin !== "https://accounts.google.com") return json({ error: "identity_unavailable" }, 503);
  const headers = withCookies(response);
  headers.set("content-type", "application/json");
  return new Response(JSON.stringify({ url: url.href }), { headers });
}
