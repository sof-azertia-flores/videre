import { createServer } from 'node:http';
import { parseArgs } from 'node:util';
import { createApp } from './http.ts';
import { Store } from './store.ts';

const { values } = parseArgs({
  options: {
    host: { type: 'string', default: process.env.HOST || '127.0.0.1' },
    port: { type: 'string', default: process.env.PORT || '3000' },
    origin: { type: 'string', default: process.env.VIDERE_ORIGIN },
    dev: { type: 'boolean' },
  },
});
const host = values.host;
const port = Number(values.port);
const name = host === '0.0.0.0' ? '127.0.0.1' : host.includes(':') ? '[' + host + ']' : host;
const origin = new URL(values.origin || 'http://' + name + ':' + port).origin;
const token = process.env.VIDERE_TOKEN;
const password = process.env.VIDERE_PASSWORD;
const apiKey = process.env.VIDERE_API_KEY;
const feedKey = process.env.VIDERE_FEED_KEY;
if (!password && !token && !['127.0.0.1', 'localhost', '::1'].includes(host)) {
  console.warn(
    'Videre has no access key. Only use this configuration on a trusted private network or behind an authenticated proxy.',
  );
}
const store = new Store();
await store.initialize();
const app = createApp(store, { origin, token, password, apiKey, feedKey, development: values.dev });
const server = createServer(app);
let web: import('vite').ViteDevServer | undefined;
if (values.dev) {
  const vite = await import('vite');
  web = await vite.createServer({
    // Avoid temporary bundled configuration files that retrigger node --watch.
    configLoader: 'native',
    server: {
      middlewareMode: true,
      hmr: { server },
      allowedHosts: [new URL(origin).hostname],
      fs: {
        deny: [
          '.env',
          '.env.*',
          '*.{crt,pem}',
          '**/.git/**',
          '**/data/**',
          '**/*.sqlite*',
          '**/server/**',
        ],
      },
    },
    appType: 'spa',
  });
  app.use(web.middlewares);
}
server.listen(port, host, () => console.log('Videre is listening at ' + origin));
function stop() {
  void web?.close();
  server.close(() => {
    store.close();
  });
  server.closeAllConnections();
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
