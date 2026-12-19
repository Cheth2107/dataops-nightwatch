import { z } from 'zod';
import { createApp } from './app.ts';

const port = z.coerce.number().int().min(1).max(65535).default(3000);
const parsed = port.safeParse(process.env.PORT);

if (!parsed.success) {
  console.error('Invalid PORT: expected an integer from 1 to 65535.');
  process.exit(1);
}

const server = createApp().listen(parsed.data, '127.0.0.1', () => {
  console.info(
    `DataOps NightWatch listening on http://127.0.0.1:${parsed.data}`,
  );
});

server.on('error', (error: NodeJS.ErrnoException) => {
  console.error(`HTTP server failed: ${error.code ?? 'UNKNOWN'}`);
  process.exitCode = 1;
});

function shutdown() {
  server.close((error) => {
    if (error) process.exitCode = 1;
  });
  setTimeout(() => {
    server.closeAllConnections();
  }, 5000).unref();
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
