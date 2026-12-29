import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { once } from 'node:events';
import { DOMParser } from '@xmldom/xmldom';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/sdk/types.js';
import { createApp, type HttpOptions } from '../server/http.ts';
import { Store } from '../server/store.ts';
import { pageText, type Book, type Library } from '../shared/model.ts';

async function instance(t: TestContext, options: Omit<HttpOptions, 'origin'> = {}) {
  const store = new Store(':memory:');
  await store.initialize(false);
  const server = createApp(store, { origin: 'https://books.example.com', ...options }).listen(
    0,
    '127.0.0.1',
  );
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const url = 'http://127.0.0.1:' + addr.port;
  t.after(() => {
    server.close();
    server.closeAllConnections();
    store.close();
  });
  return { url, store, request: (path: string, init?: RequestInit) => fetch(url + path, init) };
}

const data = (result: { [key: string]: unknown }) =>
  result.structuredContent as Record<string, unknown>;

const post = (payload: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(payload),
});

test('MCP negotiates every protocol version advertised by the SDK', async (t) => {
  const { request } = await instance(t);
  for (const protocolVersion of SUPPORTED_PROTOCOL_VERSIONS) {
    const response = await request(
      '/mcp',
      post(
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion, capabilities: {}, clientInfo: { name: 'test', version: '1' } },
        },
        { accept: 'application/json, text/event-stream' },
      ),
    );
    assert.equal(response.status, 200);
    assert.equal((await response.json()).result.protocolVersion, protocolVersion);
  }
});

test('a published MCP book, REST reader, resource and tag feed share stable page addresses', async (t) => {
  const { request, url } = await instance(t);
  const client = new Client({ name: 'videre-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url + '/mcp')));
  t.after(() => client.close());
  const tools = await client.listTools();
  assert.ok(tools.tools.some((tool) => tool.name === 'publish_book'));
  const published = await client.callTool({
    name: 'publish_book',
    arguments: {
      title: 'A & B <C>',
      author: 'J. A.',
      format: 'html',
      tags: ['Sky & sea', 'sky & SEA'],
      content:
        '<h1>Clouds</h1><a href="#wind">Wind</a><p>Azure</p><h2 id="wind">Gales</h2><p>North</p>',
    },
  });
  assert.ok(!published.isError, JSON.stringify(published.content));
  const { id } = published.structuredContent as unknown as Book;
  const metadata = (await request('/api/library').then((r) => r.json())) as Library;
  assert.equal(metadata.books[0].id, id);
  assert.deepEqual(metadata.books[0].tags, ['Sky & sea']);
  const read = await client.callTool({ name: 'read_page', arguments: { id, page: 1 } });
  const layout = await request('/api/books/' + id + '/versions/1').then((r) => r.json());
  assert.equal(data(read).text, pageText(layout.pages[0]));
  assert.deepEqual(data(read).links, [{ text: 'Wind', page: 2 }]);
  assert.equal(data(read).url, 'https://books.example.com/read/' + id + '/1/1');
  const resource = await client.readResource({
    uri: 'videre://books/' + id + '/versions/1/pages/2',
  });
  assert.ok('text' in resource.contents[0]);
  assert.equal(resource.contents[0].text, pageText(layout.pages[1]));
  await client.callTool({ name: 'save_progress', arguments: { id, page: 2 } });
  await client.callTool({ name: 'set_bookmark', arguments: { id, page: 2, enabled: true } });
  assert.equal((await request('/api/library').then((r) => r.json())).bookmarks[0].page, 2);
  const second = await request(
    '/api/books/' + id + '/versions',
    post({ format: 'text', content: 'Second edition.' }),
  );
  assert.equal(second.status, 201);
  const book = await second.json();
  assert.equal(book.editions[0].progress, null);
  assert.equal(book.editions[1].progress.page, 2);
  const old = await client.callTool({
    name: 'search_book',
    arguments: { id, version: 1, query: 'north' },
  });
  assert.deepEqual(data(old).hits, [{ page: 2, excerpt: 'Gales North' }]);
  const feed = await request('/rss.xml?tag=sky%20%26%20sea');
  assert.match(feed.headers.get('Content-Type')!, /application\/rss\+xml/);
  const xml = new DOMParser().parseFromString(await feed.text(), 'application/xml');
  const items = xml.getElementsByTagName('item');
  assert.equal(items.length, 2);
  assert.equal(items[0].getElementsByTagName('title')[0].textContent, 'A & B <C> (v2)');
  assert.equal(items[1].getElementsByTagName('link')[0].textContent, data(read).url);
  assert.notEqual(
    items[1].getElementsByTagName('guid')[0].textContent,
    items[0].getElementsByTagName('guid')[0].textContent,
  );
  assert.doesNotMatch(await request('/rss.xml?tag=hotel').then((r) => r.text()), /<item>/);
  const invalidPage = await client.callTool({ name: 'read_page', arguments: { id, page: 99 } });
  assert.equal(invalidPage.isError, true);
});

test('legacy event stream and stdio work with the official MCP client', async (t) => {
  const { url } = await instance(t);
  for (const transport of [
    new SSEClientTransport(new URL(url + '/sse')),
    new StdioClientTransport({
      command: process.execPath,
      args: ['server/stdio.ts'],
      env: { VIDERE_STARTER: '0', VIDERE_DB: ':memory:' },
    }),
  ]) {
    const client = new Client({ name: 'legacy-test', version: '1' });
    try {
      await client.connect(transport);
      const list = await client.callTool({ name: 'list_books', arguments: {} });
      assert.equal(data(list).total, 0);
      const { resources } = await client.listResources();
      assert.ok(resources.some((r) => r.uri === 'videre://library'));
    } finally {
      await client.close();
    }
  }
});

test('password sessions, agent credentials and read-only RSS keys stay separate', async (t) => {
  const password = 'reader secret';
  const apiKey = 'agent-secret';
  const feedKey = 'feed-secret';
  const { request, url } = await instance(t, { password, apiKey, feedKey });
  const bearer = (key: string) => ({ authorization: 'Bearer ' + key });
  const login = await request('/api/session', post({ password }));
  assert.equal(login.status, 204);
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  const library = await request('/api/library', { headers: { cookie } });
  const result = (await library.json()) as Library;
  assert.ok(result.secured && result.sessionExpires! > Date.now());
  assert.deepEqual(result.access, { mcp: true, feed: true });
  for (const key of [apiKey, feedKey]) {
    assert.equal((await request('/api/session', post({ password: key }))).status, 401);
    assert.equal((await request('/api/books', { headers: bearer(key) })).status, 401);
  }
  for (const url of ['/api/mcp', '/api/MCP/', '/mcp', '/sse', '/messages']) {
    for (const headers of [{ cookie }, bearer(password), bearer(feedKey)]) {
      assert.equal((await request(url, { headers })).status, 401);
    }
  }
  assert.equal((await request('/rss.xml', { headers: bearer(apiKey) })).status, 401);
  assert.equal((await request('/rss.xml', { headers: bearer(feedKey) })).status, 200);
  assert.equal(
    (
      await request('/feed.xml', {
        headers: { authorization: 'Basic ' + Buffer.from('videre:' + feedKey).toString('base64') },
      })
    ).status,
    200,
  );
  const client = new Client({ name: 'external-agent', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url + '/api/mcp'), {
      requestInit: { headers: bearer(apiKey) },
    }),
  );
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.ok(tools.some((tool) => tool.name === 'list_books'));
  const response = await client.callTool({ name: 'list_books', arguments: {} });
  assert.equal(data(response).total, 0);
  await request('/api/session', { method: 'DELETE', headers: { cookie } });
  assert.equal((await request('/api/library', { headers: { cookie } })).status, 401);
});

test('password-only configuration keeps service access closed', async (t) => {
  const { request, store } = await instance(t, { password: 'reader' });
  for (const endpoint of ['/api/library', '/api/mcp', '/mcp', '/rss.xml']) {
    assert.equal(
      (await request(endpoint, { headers: { authorization: 'Bearer reader' } })).status,
      401,
    );
  }
  const origin = 'http://localhost';
  assert.throws(() => createApp(store, { origin, apiKey: 'abc' }), /VIDERE_PASSWORD/);
  assert.throws(() => createApp(store, { origin, password: 'abc', apiKey: 'abc' }), /distinct/);
  assert.throws(() => createApp(store, { origin, password: 'abc', token: 'abc' }), /VIDERE_TOKEN/);
});

test('an access key protects API, MCP and RSS, with an HttpOnly browser session', async (t) => {
  const token = 'a test key';
  const { request } = await instance(t, { token });
  for (const endpoint of ['/api/library', '/mcp', '/sse', '/messages', '/rss.xml', '/feed.xml']) {
    assert.equal((await request(endpoint)).status, 401);
  }
  const auth = { authorization: 'Bearer ' + token };
  assert.equal((await request('/api/library', { headers: auth })).status, 200);
  assert.equal(
    (
      await request('/rss.xml', {
        headers: { authorization: 'Basic ' + Buffer.from('videre:' + token).toString('base64') },
      })
    ).status,
    200,
  );
  assert.equal((await request('/api/session', post({ token: 'wrong' }))).status, 401);
  const login = await request('/api/session', post({ token }));
  const header = login.headers.get('set-cookie')!;
  assert.match(header, /HttpOnly.*Secure.*SameSite=Strict/);
  const cookie = header.split(';')[0];
  assert.equal((await request('/api/library', { headers: { cookie } })).status, 200);
  assert.equal(
    (await request('/api/books', post({}, { cookie, origin: 'https://unrelated.example' }))).status,
    403,
  );
  assert.equal((await request('/mcp', post({}, { ...auth, origin: 'null' }))).status, 403);
  assert.equal(
    (await request('/api/session', { method: 'DELETE', headers: { cookie } })).status,
    204,
  );
  assert.equal((await request('/api/library', { headers: { cookie } })).status, 401);
});
