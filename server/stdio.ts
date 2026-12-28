import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMcp } from './mcp.ts';
import { Store } from './store.ts';

const store = new Store();
await store.initialize();
const origin = new URL(
  process.env.VIDERE_ORIGIN || 'http://127.0.0.1:' + (process.env.PORT || '3000'),
).origin;
const server = createMcp(store, origin);
server.server.onclose = () => store.close();
await server.connect(new StdioServerTransport());
