import { createApp } from './app.js';
import { disposeServices } from './services/index.js';

const app = createApp();
const PORT = parseInt(process.env.PORT || '3000', 10);

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Services Demo API running on port ${PORT}`);
  console.log(`Health: http://localhost:${PORT}/health`);
  console.log(`Catalog: http://localhost:${PORT}/api/services`);
  console.log(`Status: http://localhost:${PORT}/api/status`);
  console.log(`UI: http://localhost:${PORT}/`);
});

async function shutdown(signal: string) {
  console.log(`${signal} received, shutting down gracefully`);
  server.close(async () => {
    await disposeServices();
    console.log('Server closed');
    process.exit(0);
  });
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
