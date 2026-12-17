import { createHandler } from "../server/archive-handler.mjs";
import { createNeonStore } from "../server/neon-store.mjs";

const handle = createHandler({
  getSecret: () => process.env.QC_OWNER_KEY,
  getStore: () => createNeonStore(process.env.QC_DATABASE_URL)
});
export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
