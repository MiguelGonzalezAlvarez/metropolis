import { createMetropolisServer } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const server = createMetropolisServer(config);

server.httpServer.listen(config.port, () => {
  console.log(
    `[metropolis-server] listening on :${config.port} (store=${server.store.kind}, db=${server.history.kind}, reconnectGraceMs=${config.reconnectGraceMs})`,
  );
});

const shutdown = async (signal: string): Promise<void> => {
  console.log(`[metropolis-server] received ${signal}, shutting down...`);
  await server.close();
  process.exit(0);
};

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
