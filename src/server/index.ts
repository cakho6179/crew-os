import { serve } from "@hono/node-server";
import { createCrewApp } from "./app.js";

const port = process.env.PORT ? Number(process.env.PORT) : 4101;
const storePath = process.env.CREW_STORE_PATH || ".data/crew-os.json";
const app = createCrewApp(storePath);

const server = serve(
  {
    fetch: app.fetch,
    port,
  },
  (info) => {
    console.log(`[crew-os] API server listening on http://127.0.0.1:${info.port}`);
  }
);

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[crew-os] Received ${signal}, closing HTTP server gracefully...`);
  server.close((err) => {
    if (err) {
      console.error("[crew-os] Error during graceful shutdown:", err);
      process.exit(1);
    }
    process.exit(0);
  });
  setTimeout(() => {
    console.error("[crew-os] Forced shutdown after timeout.");
    process.exit(1);
  }, 5000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
