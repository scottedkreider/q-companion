export function pilotConfig(env = process.env) {
  if (env.QC_CLOUD_ENABLED !== "1") return null;
  const origin = new URL(env.QC_APP_ORIGIN);
  const upstream = new URL(env.NEON_AUTH_URL);
  if (origin.protocol !== "https:" || upstream.protocol !== "https:" ||
      !env.DATABASE_URL || !env.QC_PILOT_EMAIL?.trim() || !(env.NEON_AUTH_COOKIE_SECRET?.length >= 32)) {
    throw new Error("Cloud configuration is incomplete.");
  }
  return {
    origin: origin.origin,
    database: env.DATABASE_URL,
    pilotEmail: env.QC_PILOT_EMAIL.trim().toLowerCase(),
    baseUrl: upstream.href.replace(/\/$/, ""),
    cookieSecret: env.NEON_AUTH_COOKIE_SECRET,
  };
}
