const { env, assertRequiredEnv } = require('./config/env');
const { connectDB, disconnectDB } = require('./config/db');
const app = require('./app');

const SHUTDOWN_TIMEOUT_MS = 10000;

let server = null;
let isShuttingDown = false;

async function startServer() {
  try {
    assertRequiredEnv(['MONGODB_URI', 'JWT_SECRET']);
    await connectDB();
    if (isShuttingDown) return;

    server = app.listen(env.PORT, () => {
      console.info(
        `[Server] INNOVEXA backend listening on port ${env.PORT} (${env.NODE_ENV})`
      );
    });
  } catch (err) {
    console.error(`[Startup Error] ${err.message}`);
    process.exit(1);
  }
}

async function shutdown(signal, exitCode = 0) {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  console.info(`[Server] Received ${signal}. Shutting down gracefully...`);

  const forceTimer = setTimeout(() => {
    console.error('[Shutdown Error] Graceful shutdown timed out. Forcing exit.');
    if (server && typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);

  if (typeof forceTimer.unref === 'function') {
    forceTimer.unref();
  }

  try {
    if (server && server.listening) {
      if (typeof server.closeIdleConnections === 'function') {
        server.closeIdleConnections();
      }
      await new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }

    await disconnectDB();
    clearTimeout(forceTimer);
    process.exit(exitCode);
  } catch (err) {
    clearTimeout(forceTimer);
    console.error(`[Shutdown Error] ${err.message}`);
    process.exit(1);
  }
}

process.on('SIGINT', () => shutdown('SIGINT', 0));
process.on('SIGTERM', () => shutdown('SIGTERM', 0));

process.on('unhandledRejection', (err) => {
  console.error(`[Unhandled Rejection] ${err instanceof Error ? err.message : String(err)}`);
  shutdown('unhandledRejection', 1);
});

process.on('uncaughtException', (err) => {
  console.error(`[Uncaught Exception] ${err.message}`);
  shutdown('uncaughtException', 1);
});

startServer();
