import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { ensureAdmin, seedDemo } from './seed.js';
import { createServices } from './services/index.js';

const SEAL_EVERY_MS = 10 * 60_000;
const log = (level, message, extra = {}) => console.log(JSON.stringify({ level, message, ...extra }));

const config = loadConfig();
const services = await createServices(config);
await ensureAdmin(services);
if (config.demoMode) {
  log('warn', 'DEMO_MODE is on: published passwords and a demo authenticator are active. Never expose this instance.');
  await seedDemo(services);
}

const server = createApp(services).listen(config.port, () => log('info', `API listening on ${config.port}`));

const sealing = setInterval(() => {
  services.audit.sealIfNeeded().catch((error) => log('error', 'Periodic audit seal failed', { cause: String(error.cause ?? error) }));
}, SEAL_EVERY_MS);

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    clearInterval(sealing);
    server.close(async () => { await services.close(); process.exit(0); });
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
