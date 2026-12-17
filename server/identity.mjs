import { createRemoteJWKSet, jwtVerify } from "jose";

export function createIdentityVerifier(baseUrl, jwksUrl, options = {}) {
  const origin = new URL(baseUrl).origin;
  const keys = options.keys || createRemoteJWKSet(new URL(jwksUrl));
  return async function identify(request) {
    const auth = request.headers.get("authorization") || "";
    if (!auth.startsWith("Bearer ") || auth.length > 16000) return null;
    try {
      const { payload } = await jwtVerify(auth.slice(7), keys, {
        algorithms: ["EdDSA"], issuer: origin, audience: origin,
        requiredClaims: ["sub", "exp", "iat"], maxTokenAge: "16m", clockTolerance: 5
      });
      if (typeof payload.sub !== "string" || !payload.sub || payload.sub.length > 200 ||
          payload.role !== "authenticated" || payload.banned === true ||
          payload.emailVerified !== true || (payload.id != null && payload.id !== payload.sub)) return null;
      const expected = request.headers.get("x-qc-owner");
      if (expected && expected !== payload.sub) return null;
      return { id: payload.sub };
    } catch { return null; }
  };
}
