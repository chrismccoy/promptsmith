import { config as defaultConfig } from "../config/index.js";
import {
  createAppContext,
  prepareStorage,
  sweepStorage,
} from "../app/context.js";
import { createApp } from "../server.js";
import { pathToFileURL } from "node:url";

const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

export function afterListening(context, { host, port }) {
  context.logger.log(
    `Promptsmith listening on http://${host}:${port} (${context.config.env})`,
  );
  if (host !== "127.0.0.1" && host !== "localhost") {
    context.logger.warn(
      `Bound to ${host}, so the sign-in page is reachable from the network. Every page behind it requires a session, but the login form and its rate limiter are now exposed to anyone who can route to this host.`,
    );
  }
  context.submissionService.run();
  if (!context.config.openai.apiKey) {
    context.logger.warn(
      "OPENAI_API_KEY is not set - /api/evaluate will return an error until it is.",
    );
  }
}

export function startServer({
  port = defaultConfig.port,
  host = defaultConfig.host,
  context = createAppContext(),
  signals = true,
} = {}) {
  prepareStorage(context);
  const app = createApp(context);
  const server = app.listen(port, host, () =>
    afterListening(context, { host, port }),
  );

  const sweeper = setInterval(() => {
    try {
      sweepStorage(context);
    } catch (error) {
      context.logger.error("[serve] sweeping expired rows failed:", error);
    }
  }, SWEEP_INTERVAL_MS);
  sweeper.unref();

  let stopping = null;

  function shutdown() {
    stopping ??= new Promise((resolve) => {
      clearInterval(sweeper);
      if (signals) {
        process.off("SIGTERM", onSignal);
        process.off("SIGINT", onSignal);
      }
      const closeDatabase = () => {
        if (context.db?.open) context.db.close();
        resolve();
      };
      if (server.listening) server.close(closeDatabase);
      else closeDatabase();
    });
    return stopping;
  }

  function onSignal(signal) {
    context.logger.log(`[serve] ${signal} received, shutting down.`);
    shutdown();
  }

  server.on("error", (error) => {
    context.logger.error(
      `[serve] could not listen on ${host}:${port}: ${error.code ?? error.message}`,
    );
    process.exitCode = 1;
    shutdown();
  });

  if (signals) {
    process.on("SIGTERM", onSignal);
    process.on("SIGINT", onSignal);
  }

  return { server, shutdown };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  startServer();
}
