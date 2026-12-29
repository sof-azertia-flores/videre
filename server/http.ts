import { randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import express, { type ErrorRequestHandler, type Request } from 'express';
import compression from 'compression';
import { z } from 'zod';
import { rss } from './feed.ts';
import { mountMcp } from './mcp.ts';
import type { Store } from './store.ts';
import { friendlyError, positive, Problem, tagName } from './validation.ts';

export interface HttpOptions {
  origin: string;
  token?: string;
  password?: string;
  apiKey?: string;
  feedKey?: string;
  development?: boolean;
}

const guarded = ['/api', '/mcp', '/sse', '/messages', '/rss.xml', '/feed.xml'];
const cookieName = 'videre_session';
const ttl = 30 * 24 * 60 * 60 * 1000;

function validSecret(value: unknown, token: string) {
  if (typeof value !== 'string') return false;
  const buf = Buffer.from(value),
    expected = Buffer.from(token);
  return buf.length === expected.length && timingSafeEqual(buf, expected);
}

function sessionId(req: Request) {
  const start = cookieName + '=';
  return req.headers.cookie
    ?.split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(start))
    ?.slice(start.length);
}

export function createApp(store: Store, options: HttpOptions) {
  const app = express();
  const url = new URL(options.origin);
  const origin = url.origin;
  const { token, password, apiKey, feedKey } = options;
  const separate = [password, apiKey, feedKey].some((v) => v !== undefined);
  if (separate && !password) throw new Error('Set VIDERE_PASSWORD to enable separate credentials.');
  if (separate && token)
    throw new Error('Remove the legacy VIDERE_TOKEN when using VIDERE_PASSWORD.');
  if (separate) {
    const credentials = [password, apiKey, feedKey].filter(Boolean);
    if (new Set(credentials).size !== credentials.length)
      throw new Error('Use distinct values for the password, MCP key and feed key.');
  }
  const readerPassword = password || token;
  const sessions = new Map<string, number>();
  const localNames = new Set(['localhost', '127.0.0.1', '[::1]', url.hostname]);
  for (const adapter of Object.values(networkInterfaces())) {
    for (const entry of adapter || [])
      localNames.add(isIP(entry.address) === 6 ? '[' + entry.address + ']' : entry.address);
  }

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    });
    if (!options.development)
      res.set(
        'Content-Security-Policy',
        "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'",
      );
    if (!localNames.has(req.hostname)) {
      res.status(403).json({ error: 'Unrecognized host. Check VIDERE_ORIGIN.' });
      return;
    }
    const from = req.get('Origin');
    const local = req.protocol + '://' + req.get('Host');
    if (
      (from && from !== origin && from !== local) ||
      (req.get('Sec-Fetch-Site') === 'cross-site' && !['GET', 'HEAD'].includes(req.method))
    ) {
      res.status(403).json({ error: 'Cross-origin requests are not allowed.' });
      return;
    }
    next();
  });
  app.use(guarded, (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  app.post('/api/session', express.json({ limit: '4kb' }), (req, res) => {
    if (readerPassword && !validSecret(req.body?.password ?? req.body?.token, readerPassword)) {
      res.status(401).json({ error: 'That library password is incorrect.' });
      return;
    }
    const key = randomBytes(32).toString('hex');
    for (const [id, expiry] of sessions) if (expiry < Date.now()) sessions.delete(id);
    if (sessions.size >= 64) sessions.delete(sessions.keys().next().value!);
    sessions.set(key, Date.now() + ttl);
    res
      .cookie(cookieName, key, {
        httpOnly: true,
        secure: url.protocol === 'https:',
        sameSite: 'strict',
        maxAge: ttl,
      })
      .sendStatus(204);
  });
  app.delete('/api/session', (req, res) => {
    sessions.delete(sessionId(req) || '');
    res.clearCookie(cookieName).sendStatus(204);
  });
  app.use(guarded, (req, res, next) => {
    const base = req.baseUrl.toLowerCase();
    const feed = base.endsWith('.xml');
    const keyEndpoint = base === '/api' && /^\/mcp\/?$/i.test(req.path);
    const agent = keyEndpoint || ['/mcp', '/sse', '/messages'].includes(base);
    if (!readerPassword && !keyEndpoint) return next();

    const auth = req.get('Authorization') || '';
    const sid = sessionId(req);
    const canUseCookie = !keyEndpoint && !(separate && agent);
    if (canUseCookie && sid && (sessions.get(sid) || 0) > Date.now()) return next();

    // Legacy installations keep their single access key. Separate credentials
    // never grant Bearer access to the reader's REST endpoints.
    const key = token || (agent ? apiKey : feed ? feedKey : undefined);
    if (key && /^Bearer /i.test(auth) && validSecret(auth.slice(7), key)) return next();
    if (key && feed && /^Basic /i.test(auth)) {
      const basic = Buffer.from(auth.slice(6), 'base64').toString('utf8');
      if (basic.startsWith('videre:') && validSecret(basic.slice(7), key)) return next();
    }
    if (feed && key) res.set('WWW-Authenticate', 'Basic realm="Videre"');
    else if (agent || token) res.set('WWW-Authenticate', 'Bearer realm="Videre"');
    res
      .status(401)
      .json({
        error: agent
          ? 'Use Streamable HTTP with your Videre API key as a Bearer token.'
          : 'Unlock your library to continue.',
      });
  });
  app.use(guarded, express.json({ limit: '34mb' }));
  mountMcp(app, store, origin);
  app.use(compression());
  app.get(['/rss.xml', '/feed.xml'], (req, res) => {
    const tag = tagName.optional().parse(req.query.tag);
    res.type('application/rss+xml').send(rss(store.books(), origin, tag));
  });
  app.get('/api/library', (req, res) => {
    res.json({
      books: store.books(),
      bookmarks: store.bookmarks(),
      secured: !!readerPassword,
      sessionExpires: sessions.get(sessionId(req) || ''),
      ...(separate && { access: { mcp: !!apiKey, feed: !!feedKey } }),
    });
  });
  app.get('/api/books', (_req, res) => res.json(store.books()));
  app.post('/api/books', async (req, res) => {
    res.status(201).json(await store.publish(req.body));
  });
  app.delete('/api/starter', (_req, res) => res.json({ removed: store.clearSamples() }));
  app.patch('/api/tags', (req, res) => {
    const { from, to } = z.object({ from: tagName, to: tagName.nullable() }).parse(req.body);
    res.json({ updated: store.renameTag(from, to) });
  });
  const book = '/api/books/:id';
  const edition = '/api/books/:id/versions/:version';
  const number = (value: string) => positive.parse(Number(value));
  app.get(book, (req, res) => res.json(store.book(req.params.id)));
  app.delete(book, (req, res) => {
    store.remove(req.params.id);
    res.sendStatus(204);
  });
  app.put(`${book}/tags` as const, (req, res) =>
    res.json(store.tag(req.params.id, req.body?.tags)),
  );
  app.post(`${book}/versions` as const, async (req, res) => {
    res.status(201).json(await store.publish(req.body, req.params.id));
  });
  app.get(edition, (req, res) => res.json(store.layout(req.params.id, number(req.params.version))));
  app.get(`${edition}/assets/:hash` as const, (req, res) => {
    const { id, version, hash } = req.params;
    const asset = store.asset(id, number(version), hash);
    res.type(asset.mime).send(asset.data);
  });
  app.get(`${edition}/source` as const, (req, res) => {
    const { id, version } = req.params;
    const e = store.edition(id, number(version));
    const ext = { markdown: 'md', text: 'txt', epub: 'epub', html: 'html' }[e.format];
    const name = e.title.replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 100) || 'book';
    res.attachment(name + '-v' + e.version + '.' + ext).type('application/octet-stream');
    res.set('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(store.source(id, e.version));
  });
  app.put(`${edition}/progress` as const, (req, res) =>
    res.json(store.saveProgress(req.params.id, number(req.params.version), req.body)),
  );
  app.delete(`${edition}/progress` as const, (req, res) => {
    store.resetProgress(req.params.id, number(req.params.version));
    res.sendStatus(204);
  });
  app.put(`${edition}/bookmarks/:page` as const, (req, res) => {
    const { id, version, page } = req.params;
    res.json(store.bookmark(id, number(version), number(page), true));
  });
  app.delete(`${edition}/bookmarks/:page` as const, (req, res) => {
    const { id, version, page } = req.params;
    store.bookmark(id, number(version), number(page), false);
    res.sendStatus(204);
  });
  app.use(guarded, (_req, res) => {
    res.status(404).json({ error: 'Unknown endpoint.' });
  });
  if (!options.development) {
    const dist = fileURLToPath(new URL('../dist/', import.meta.url));
    app.use(express.static(dist, { index: false }));
    app.get(['/', '/tags', '/bookmarks', '/read/:id/:version/:page'], (_req, res) =>
      res.sendFile(dist + 'index.html'),
    );
  }
  const errors: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    if (error?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Book upload too large.' });
      return;
    }
    if (error?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON.' });
      return;
    }
    const status =
      error instanceof Problem ? error.status : error instanceof z.ZodError ? 400 : 500;
    res.status(status).json({ error: friendlyError(error) });
  };
  app.use(errors);
  return app;
}
