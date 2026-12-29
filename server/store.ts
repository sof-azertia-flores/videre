import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  contentPath,
  snippet,
  sameTag,
  uniqueTags,
  type Book,
  type Bookmark,
  type Edition,
  type Layout,
  type Progress,
  type Publication,
} from '../shared/model.ts';
import { prepare, type Prepared } from './content.ts';
import { checkDraft, checkVersion, draftConflict, type Draft, type Revision } from './revision.ts';
import { starter } from './starter.ts';
import {
  invalid,
  Problem,
  progressSchema,
  publicationSchema,
  tagsSchema,
  tagName,
} from './validation.ts';

const defaultDatabase = fileURLToPath(new URL('../data/videre.sqlite', import.meta.url));
const missing = () => new Problem(404, 'Book or edition not found.');

const schema = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY, tags TEXT NOT NULL, sample INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS editions (
  bookId TEXT NOT NULL REFERENCES books ON DELETE CASCADE,
  version INTEGER NOT NULL, title TEXT NOT NULL, author TEXT NOT NULL,
  language TEXT NOT NULL, format TEXT NOT NULL, note TEXT NOT NULL,
  added INTEGER NOT NULL, pageCount INTEGER NOT NULL, excerpt TEXT NOT NULL,
  cover TEXT, source BLOB NOT NULL, layout BLOB NOT NULL,
  PRIMARY KEY (bookId,version)
) STRICT;
CREATE TABLE IF NOT EXISTS drafts (
  bookId TEXT PRIMARY KEY, version INTEGER NOT NULL, revision TEXT NOT NULL,
  metadata TEXT NOT NULL, source BLOB NOT NULL, layout BLOB NOT NULL,
  FOREIGN KEY (bookId,version) REFERENCES editions ON DELETE CASCADE
) STRICT;
CREATE TABLE IF NOT EXISTS assets (
  bookId TEXT NOT NULL, version INTEGER NOT NULL, id TEXT NOT NULL,
  data BLOB NOT NULL, mime TEXT NOT NULL, PRIMARY KEY (bookId, version, id),
  FOREIGN KEY (bookId,version) REFERENCES editions ON DELETE CASCADE
) STRICT;
CREATE TABLE IF NOT EXISTS progress (
  bookId TEXT NOT NULL, version INTEGER NOT NULL, page INTEGER NOT NULL,
  part INTEGER NOT NULL, updated INTEGER NOT NULL, finished INTEGER NOT NULL,
  PRIMARY KEY (bookId,version),
  FOREIGN KEY (bookId,version) REFERENCES editions ON DELETE CASCADE
) STRICT;
CREATE TABLE IF NOT EXISTS bookmarks (
  bookId TEXT NOT NULL, version INTEGER NOT NULL, page INTEGER NOT NULL,
  added INTEGER NOT NULL, excerpt TEXT NOT NULL,
  PRIMARY KEY (bookId,version,page),
  FOREIGN KEY (bookId,version) REFERENCES editions ON DELETE CASCADE
) STRICT;
`;

export class Store {
  private db: DatabaseSync;

  constructor(path = process.env.VIDERE_DB || defaultDatabase) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
    this.db.exec(schema);
  }

  close() {
    this.db.close();
  }

  // Synchronous transactions allow a separate stdio process to share the
  // web server's WAL, including when both publish an edition concurrently.
  private transaction<T>(action: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  async initialize(samples = process.env.VIDERE_STARTER !== '0') {
    const ready = () => !!this.db.prepare("SELECT 1 FROM settings WHERE key='initialized'").get();
    if (ready()) return;
    const books: { id: string; input: Publication; added: number; doc: Prepared }[] = [];
    if (samples) {
      for (const item of starter()) books.push({ ...item, doc: await prepare(item.input) });
    }
    this.transaction(() => {
      if (ready()) return;
      for (const { id, doc, input, added } of books) this.insert(input, doc, id, 1, added, true);
      this.db.exec("INSERT INTO settings VALUES ('initialized','1')");
    });
  }

  private insert(
    input: Publication,
    doc: Prepared,
    id: string,
    version: number,
    added: number,
    sample = false,
  ) {
    if (version === 1) {
      this.db
        .prepare('INSERT INTO books VALUES(?,?,?)')
        .run(id, JSON.stringify(input.tags ?? []), Number(sample));
    } else {
      this.db
        .prepare('UPDATE books SET tags=COALESCE(?,tags), sample=0 WHERE id=?')
        .run(input.tags ? JSON.stringify(input.tags) : null, id);
    }
    const cover = doc.cover
      ? contentPath(id, version) + '/assets/' + doc.cover
      : sample
        ? '/covers/' + id + '.webp'
        : version > 1
          ? this.edition(id, version - 1).cover
          : null;
    const { pages, language } = doc.layout;
    const excerpt = snippet(
      pages.find((p) => p.some((b) => b.kind === 'paragraph')) || pages[0],
      260,
    );
    this.db
      .prepare(
        `INSERT INTO editions
       (bookId,version,title,author,language,format,note,added,pageCount,excerpt,cover,source,layout)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        id,
        version,
        doc.title,
        doc.author,
        language,
        input.format,
        input.note || '',
        added,
        pages.length,
        excerpt,
        cover,
        gzipSync(doc.bytes),
        gzipSync(JSON.stringify(doc.layout)),
      );
    const insertAsset = this.db.prepare('INSERT INTO assets VALUES (?,?,?,?,?)');
    for (const [hash, { data, mime }] of doc.assets) insertAsset.run(id, version, hash, data, mime);
  }

  async publish(raw: Publication, bookId?: string, revision?: Revision) {
    const input = publicationSchema.parse(raw);
    if (bookId) {
      const existing = this.edition(bookId);
      if (revision) checkVersion(existing.version, revision.version);
      input.title ||= existing.title;
      input.author ||= existing.author;
    }
    const doc = await prepare(input);
    const id = bookId ?? randomUUID();
    return this.transaction(() => {
      const version = bookId ? this.edition(bookId).version + 1 : 1;
      if (revision) {
        checkVersion(version - 1, revision.version);
        this.discardDraft(id, revision);
      }
      this.insert(input, doc, id, version, Date.now());
      return this.book(id);
    });
  }

  books(id?: string): Book[] {
    const result = new Map<string, Book>();
    const rows = this.db
      .prepare(
        `SELECT b.id,b.tags,b.sample,
      e.version,e.title,e.author,e.language,e.format,e.note,e.added,e.pageCount,e.excerpt,e.cover,
      p.page,p.part,p.updated,p.finished
      FROM books b JOIN editions e ON e.bookId=b.id
      LEFT JOIN progress p ON p.bookId=b.id AND p.version=e.version
      ${id !== undefined ? 'WHERE b.id=?' : ''}
      ORDER BY e.version DESC`,
      )
      .all(...(id !== undefined ? [id] : []));
    for (const row of rows) {
      const { id, tags, sample, page, part, updated, finished, ...metadata } = row;
      const key = String(id);
      if (!result.has(key))
        result.set(key, {
          id: key,
          tags: JSON.parse(String(tags)),
          sample: !!sample,
          editions: [],
        });
      const progress = page ? { page, part, updated, finished: !!finished } : null;
      result.get(key)!.editions.push({ ...metadata, progress } as Edition);
    }
    return [...result.values()].sort((a, b) => b.editions[0].added - a.editions[0].added);
  }

  book(id: string) {
    const book = this.books(id)[0];
    if (!book) throw missing();
    return book;
  }

  edition(id: string, version?: number) {
    const editions = this.book(id).editions;
    const edition =
      version === undefined ? editions[0] : editions.find((e) => e.version === version);
    if (!edition) throw missing();
    return edition;
  }

  draft(id: string): Draft | null {
    const row = this.db.prepare('SELECT metadata FROM drafts WHERE bookId=?').get(id);
    return row ? JSON.parse(String(row.metadata)) : null;
  }

  saveDraft(
    id: string,
    expected: string | undefined,
    draft: Draft,
    source: Uint8Array,
    layout: Layout,
  ) {
    const encoded = gzipSync(source),
      pages = gzipSync(JSON.stringify(layout));
    this.transaction(() => {
      checkVersion(this.edition(id).version, draft.version);
      checkDraft(this.draft(id), expected);
      this.db
        .prepare('INSERT OR REPLACE INTO drafts VALUES (?,?,?,?,?,?)')
        .run(id, draft.version, draft.draftRevision, JSON.stringify(draft), encoded, pages);
    });
  }

  discardDraft(id: string, { version, draftRevision }: Revision) {
    const result = this.db
      .prepare('DELETE FROM drafts WHERE bookId=? AND version=? AND revision=?')
      .run(id, version, draftRevision);
    if (!result.changes) throw draftConflict();
  }

  private draftFile(id: string, revision: string, file: 'source' | 'layout') {
    const row = this.db
      .prepare('SELECT ' + file + ' FROM drafts WHERE bookId=? AND revision=?')
      .get(id, revision);
    if (!row) throw draftConflict();
    return gunzipSync(row[file] as Uint8Array);
  }

  layout(id: string, version: number, draftRevision?: string): Layout {
    if (draftRevision)
      return JSON.parse(this.draftFile(id, draftRevision, 'layout').toString('utf8'));
    const row = this.db
      .prepare('SELECT layout FROM editions WHERE bookId=? AND version=?')
      .get(id, version);
    if (!row) throw missing();
    return JSON.parse(gunzipSync(row.layout as Uint8Array).toString('utf8'));
  }

  source(id: string, version: number, draftRevision?: string) {
    if (draftRevision) return this.draftFile(id, draftRevision, 'source');
    const row = this.db
      .prepare('SELECT source FROM editions WHERE bookId=? AND version=?')
      .get(id, version);
    if (!row) throw missing();
    return gunzipSync(row.source as Uint8Array);
  }

  asset(id: string, version: number, key: string) {
    const row = this.db
      .prepare('SELECT data,mime FROM assets WHERE bookId=? AND version=? AND id=?')
      .get(id, version, key);
    if (!row) throw new Problem(404, 'Image not found.');
    return { data: Buffer.from(row.data as Uint8Array), mime: String(row.mime) };
  }

  tag(id: string, tags: string[]) {
    const changes = this.db
      .prepare('UPDATE books SET tags=? WHERE id=?')
      .run(JSON.stringify(tagsSchema.parse(tags)), id);
    if (!changes.changes) throw missing();
    return this.book(id);
  }

  renameTag(from: string, to: string | null) {
    const prev = tagName.parse(from);
    const next = to === null ? null : tagName.parse(to);
    return this.transaction(() => {
      const books = this.books().filter((b) => b.tags.some((t) => sameTag(t, prev)));
      if (!books.length) throw new Problem(404, 'Tag not found.');
      for (const book of books) {
        this.tag(book.id, uniqueTags(book.tags.map((t) => (sameTag(t, prev) ? next || '' : t))));
      }
      return books.length;
    });
  }

  remove(id: string) {
    if (!this.db.prepare('DELETE FROM books WHERE id=?').run(id).changes) throw missing();
  }

  clearSamples() {
    return Number(
      this.db
        .prepare('DELETE FROM books WHERE sample=1 AND id NOT IN (SELECT bookId FROM drafts)')
        .run().changes,
    );
  }

  saveProgress(id: string, version: number, data: Omit<Progress, 'updated'>) {
    const { page, part, finished } = progressSchema.parse(data);
    const edition = this.edition(id, version);
    if (page > edition.pageCount) throw invalid('Page is outside this edition.');
    const updated = Date.now();
    this.db
      .prepare('INSERT OR REPLACE INTO progress VALUES(?,?,?,?,?,?)')
      .run(id, version, page, part, updated, Number(finished));
    return { page, part, finished, updated };
  }

  resetProgress(id: string, version: number) {
    this.edition(id, version);
    this.db.prepare('DELETE FROM progress WHERE bookId=? AND version=?').run(id, version);
  }

  bookmarks(): Bookmark[] {
    return this.db
      .prepare('SELECT * FROM bookmarks ORDER BY added DESC')
      .all() as unknown as Bookmark[];
  }

  bookmark(id: string, version: number, page: number, enabled: boolean) {
    if (!Number.isInteger(page) || page < 1 || page > this.edition(id, version).pageCount) {
      throw invalid('Page is outside this edition.');
    }
    if (!enabled) {
      this.db
        .prepare('DELETE FROM bookmarks WHERE bookId=? AND version=? AND page=?')
        .run(id, version, page);
      return null;
    }
    const excerpt = snippet(this.layout(id, version).pages[page - 1]);
    const added = Date.now();
    this.db
      .prepare('INSERT OR IGNORE INTO bookmarks VALUES (?,?,?,?,?)')
      .run(id, version, page, added, excerpt);
    return this.bookmarks().find(
      (b) => b.bookId === id && b.version === version && b.page === page,
    )!;
  }
}
