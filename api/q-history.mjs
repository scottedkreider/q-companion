import { pilotConfig } from "../server/pilot-config.mjs";
import { historyService, json } from "../server/history-service.mjs";
import { neonHistoryRepository } from "../server/neon-history.mjs";
import { neonPrincipal } from "../server/neon-identity.mjs";

async function handle(request) {
  try {
    const config = pilotConfig();
    if (!config) return json({ error: "cloud_disabled" }, 404);
    const url = new URL(request.url);
    const route = url.pathname.startsWith("/api/v1/history/")
      ? url.pathname.slice("/api/v1/history/".length)
      : url.searchParams.get("record");
    return await historyService(request, {
      repository: neonHistoryRepository(config.database),
      identity: incoming => neonPrincipal(incoming, config),
      origin: config.origin,
      id: route === "session" ? null : route,
      sessionOnly: route === "session",
    });
  } catch {
    console.warn("Q Companion cloud history request unavailable.");
    return json({ error: "cloud_unavailable" }, 503);
  }
}

export { handle as GET, handle as PUT, handle as DELETE };
