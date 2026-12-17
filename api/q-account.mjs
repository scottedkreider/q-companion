import { pilotConfig } from "../server/pilot-config.mjs";
import { json } from "../server/history-service.mjs";
import { handleNeonAccount } from "../server/neon-identity.mjs";

async function handle(request) {
  try {
    const config = pilotConfig();
    if (!config) return json({ error: "cloud_disabled" }, 404);
    return await handleNeonAccount(request, config, new URL(request.url).searchParams.get("action"));
  } catch {
    console.warn("Q Companion cloud sign-in unavailable.");
    return json({ error: "identity_unavailable" }, 503);
  }
}

export { handle as GET, handle as POST };
