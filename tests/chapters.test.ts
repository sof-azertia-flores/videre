import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { zipSync, strToU8, unzipSync } from 'fflate';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcp } from '../server/mcp.ts';
import { Store } from '../server/store.ts';
import { chapterIndex, chapterTool } from '../server/chapters.ts';
import { pageText } from '../shared/model.ts';

async function library(t: TestContext) {
  const db = new Store(':memory:');
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'chapter-test', version: '1' });
  const server = createMcp(db, 'https://localhost');
  await Promise.all([server.connect(a), client.connect(b)]);
  t.after(async () => {
    await client.close();
    db.close();
  });
  async function call(name: string, args: Record<string, unknown>, error = false) {
    const reply = await client.callTool({ name, arguments: args });
    assert.equal(!!reply.isError, error, name + ' ' + JSON.stringify(reply.content)?.slice(0, 200));
    return reply.structuredContent as Record<string, unknown>;
  }
  async function publish(id: string) {
    const { version, draftRevision } = db.draft(id)!;
    return call('publish_draft', { id, version, draftRevision });
  }
  return { db, client, call, publish };
}

test('MCP searches, reads, revises and inserts a single chapter at a time', async (t) => {
  const { db, client, call } = await library(t);
  const tools = (await client.listTools()).tools;
  for (const name of [
    'search_chapters',
    'read_chapter',
    'edit_chapter',
    'append_chapter',
    'publish_draft',
    'discard_draft',
  ])
    assert.ok(tools.find((tool) => tool.name === name));
  const content =
    '# One\n\n[Go](#two)\n\n~~~\n# not a heading\n~~~\n\n## Two\n\nA **purple** flower.\n\n## Three\n\nLast.';
  const { id } = await db.publish({
    content,
    format: 'markdown',
    tags: ['Atlas'],
    author: 'Author',
  });
  db.bookmark(id, 1, 1, true);
  db.saveProgress(id, 1, { page: 1, part: 0, finished: false });
  const chapters = await call('search_chapters', { id, query: 'PURPLE   flower' });
  assert.equal(chapters.version, 1);
  assert.equal(chapters.total, 1);
  assert.equal((chapters.chapters as { index: number }[])[0].index, 2);
  assert.equal((await call('search_chapters', { id, limit: 1, offset: 1 })).total, 3);
  assert.equal((await call('read_chapter', { id, index: 2 })).content, 'A purple flower.');
  const edited = await call('edit_chapter', {
    id,
    version: 1,
    index: 2,
    title: 'Revised & final',
    content: 'A new **story**.',
    note: 'Update',
  });
  assert.equal(edited.index, 2);
  assert.equal(edited.version, 1);
  assert.equal(edited.published, false);
  assert.equal(db.book(id).editions.length, 1);
  assert.equal((await call('read_chapter', { id, index: 2 })).content, 'A purple flower.');
  assert.equal((await call('read_chapter', { id, index: 2, draft: true })).content, 'A new story.');
  assert.equal((await call('search_chapters', { id, query: 'new story' })).total, 0);
  const draft = await call('search_chapters', { id, draft: true, query: 'new story' });
  assert.equal(draft.total, 1);
  assert.equal(draft.draftRevision, edited.draftRevision);
  const insertion = await call('append_chapter', {
    id,
    version: 1,
    draftRevision: draft.draftRevision,
    afterIndex: 1,
    title: 'Between',
    content: 'Intermission.',
  });
  assert.equal(insertion.index, 2);
  assert.equal(insertion.version, 1);
  assert.notEqual(insertion.draftRevision, draft.draftRevision);
  const stale = { id, version: 1, draftRevision: edited.draftRevision };
  await call('edit_chapter', { ...stale, index: 3, title: 'Lost' }, true);
  await call('edit_chapter', { id, version: 1, index: 3, title: 'Lost' }, true);
  await call('read_chapter', { ...stale, index: 2 }, true);
  await call('publish_draft', stale, true);
  await call('discard_draft', stale, true);
  const rename = await call('edit_chapter', {
    id,
    version: 1,
    draftRevision: insertion.draftRevision,
    index: 3,
    title: 'Another title',
  });
  assert.equal(
    (await call('read_chapter', { id, index: 3, draftRevision: rename.draftRevision })).content,
    'A new story.',
  );
  const end = await call('append_chapter', {
    id,
    version: 1,
    draftRevision: rename.draftRevision,
    title: 'Last',
    content: 'Thanks.',
  });
  assert.equal(end.index, 5);
  assert.equal(db.edition(id).version, 1);
  assert.equal(db.source(id, 1).toString(), content);
  const release = { id, version: 1, draftRevision: end.draftRevision };
  const published = await call('publish_draft', release);
  assert.equal(published.version, 2);
  assert.equal(published.changes, 4);
  assert.equal(db.draft(id), null);
  assert.equal(db.book(id).editions.length, 2);
  await call('publish_draft', release, true);
  assert.equal(db.edition(id).note, 'Update');
  assert.equal(db.edition(id).author, 'Author');
  assert.deepEqual(db.book(id).tags, ['Atlas']);
  assert.equal(db.edition(id, 1).progress?.page, 1);
  assert.equal(db.bookmarks()[0].version, 1);
  assert.match(db.source(id, 2).toString(), /A new \*\*story\*\*/);
  assert.equal(db.layout(id, 2).pages[0][1].runs[0].target, 3);
  const outline = chapterIndex(db.layout(id, 2));
  assert.deepEqual(
    outline.map((c) => c.title),
    ['One', 'Between', 'Another title', 'Three', 'Last'],
  );
  assert.deepEqual((await call('get_book', { id })).chapters, outline);
  assert.equal((await call('search_book', { id, query: 'Intermission' })).version, 2);
  for (const input of [
    { version: 1, index: 1, content: 'stale' },
    { version: 2, index: 2, content: '## Also a heading\n\nText' },
    { version: 2, index: 2, content: '<h2>Another</h2>', format: 'html' },
    { version: 2, index: 2, content: ' ' },
    { version: 2, index: 0, title: 'Bad' },
    { version: 2, index: 99, title: 'Bad' },
    { version: 2, index: 1 },
    { index: 1, title: 'Missing version' },
  ])
    await call('edit_chapter', { id, ...input }, true);
  await call(
    'append_chapter',
    { id, version: 2, afterIndex: 8, title: 'No', content: 'Invalid' },
    true,
  );
  await call('append_chapter', { id, version: 2, title: 'No', content: 'Body\n\n### Extra' }, true);
  await call('publish_book', { id, format: 'markdown', content: '# Entire book' }, true);
  assert.equal(db.books().length, 1);
  assert.equal(db.edition(id).version, 2);
});

test('editing cannot silently remove another chapter’s link destination', async (t) => {
  const { db, call, publish } = await library(t);
  const { id } = await db.publish({
    format: 'html',
    content: '<h1>A</h1><a href="#end">See end</a><h2>B</h2><p id="end">Destination.</p>',
  });
  await call('edit_chapter', { id, index: 2, version: 1, content: 'Replaced.' }, true);
  assert.equal(db.edition(id).version, 1);
  await call('edit_chapter', {
    id,
    index: 2,
    version: 1,
    format: 'html',
    content: '<p id="end">Replaced.</p>',
  });
  await publish(id);
  assert.equal(db.edition(id).version, 2);
});

test('HTML chapters can share pages and wrappers, and one can span many pages', async (t) => {
  const { db, call, publish } = await library(t);
  const other =
    '<section id="two"><h3>Next</h3><p><a href="#one">Back</a> unchanged.</p></section>';
  const long = 'Long paragraph. '.repeat(720).trim();
  const book =
    '<html lang="de"><body><section id="one"><h2>Part</h2><h3>First</h3><p>' +
    long +
    '</p></section>' +
    other +
    '</body></html>';
  const { id } = await db.publish({ format: 'html', content: book });
  const [first, second] = chapterIndex(db.layout(id, 1));
  assert.equal(first.page, second.page);
  assert.ok(second.endPage > second.page);
  const slice = await call('read_chapter', { id, index: 2, limit: 50 });
  assert.equal(slice.nextOffset, 50);
  assert.equal((await call('read_chapter', { id, index: 2, offset: 50 })).content, long.slice(50));
  await call('edit_chapter', {
    id,
    version: 1,
    index: 2,
    format: 'html',
    content: '<p>Read <em>this</em>.</p>',
  });
  await publish(id);
  assert.ok(db.source(id, 2).toString().includes(other));
  assert.equal(db.edition(id).language, 'de');
  await call('append_chapter', {
    id,
    version: 2,
    afterIndex: 2,
    title: 'Added',
    content: '<keep> & this.',
    format: 'text',
  });
  await publish(id);
  assert.equal((await call('read_chapter', { id, index: 3 })).content, '<keep> & this.');
  assert.equal((await call('read_chapter', { id, index: 4 })).content, 'Back unchanged.');
  assert.equal(
    db
      .layout(id, 3)
      .pages.flat()
      .flatMap((b) => b.runs)
      .find((r) => r.text === 'Back')?.target,
    1,
  );
});

test('unheaded books, intro text, and concurrent edits use stable indices per version', async (t) => {
  const { db, call, publish } = await library(t);
  const { id } = await db.publish({
    format: 'text',
    title: 'Notes',
    content: 'Notes without a heading.',
  });
  assert.equal((await call('read_chapter', { id, index: 1 })).content, 'Notes without a heading.');
  await call('append_chapter', { id, version: 1, title: 'Chapter 2', content: 'The second part.' });
  await publish(id);
  assert.equal(db.edition(id).format, 'text');
  const racing = await Promise.allSettled(
    ['New', 'Other'].map((content) =>
      chapterTool(db, 'edit_chapter', { id, version: 2, index: 1, content }),
    ),
  );
  assert.equal(racing.filter((r) => r.status === 'fulfilled').length, 1);
  await publish(id);
  assert.equal(db.edition(id).version, 3);
  assert.equal((await call('read_chapter', { id, index: 2 })).content, 'The second part.');
  await call('append_chapter', { id, version: 3, title: 'Conclusion', content: 'The end.' });
  await publish(id);
  assert.equal(db.edition(id).format, 'html');
  assert.equal((await call('read_chapter', { id, index: 3 })).content, 'The end.');
});

test('draft survives restart and can be discarded safely after a competing publication', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'videre-draft-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'data.sqlite');
  const first = new Store(path);
  const { id } = await first.publish({ format: 'markdown', content: '# First\n\nOriginal' });
  await chapterTool(first, 'edit_chapter', {
    id,
    version: 1,
    index: 1,
    content: 'Saved for later.',
  });
  const token = first.draft(id)!.draftRevision;
  first.close();
  const db = new Store(path);
  try {
    const response = await chapterTool(db, 'read_chapter', { id, draft: true, index: 1 });
    assert.ok('content' in response && response.content === 'Saved for later.');
    await db.publish({ format: 'markdown', content: '# Other\n\nPublished separately.' }, id);
    const ref = { id, version: 1, draftRevision: token };
    await assert.rejects(chapterTool(db, 'publish_draft', ref), /latest edition/);
    assert.equal(db.draft(id)?.draftRevision, token);
    await chapterTool(db, 'discard_draft', ref);
    assert.equal(db.draft(id), null);
    assert.equal(db.edition(id).version, 2);
  } finally {
    db.close();
  }
});

test('EPUB edits retain spine links, images and cover, with the original still downloadable', async (t) => {
  const { db, call, publish } = await library(t);
  const image = readFileSync('public/icon-192.png');
  const original = zipSync({
    'META-INF/container.xml': strToU8(
      '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>',
    ),
    'book.opf': strToU8(
      '<package><metadata><title>Test</title></metadata><manifest><item id="a" href="a.xhtml"/><item id="b" href="b.xhtml"/><item id="cover" href="cover.png" media-type="image/png" properties="cover-image"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>',
    ),
    'a.xhtml': strToU8('<html><body><h2 id="first">One</h2><p>Original</p></body></html>'),
    'b.xhtml': strToU8(
      '<html><body><h2>Two</h2><a href="a.xhtml#first">Back</a><img src="cover.png" alt="Art"/></body></html>',
    ),
    'cover.png': image,
  });
  const { id } = await db.publish({
    format: 'epub',
    content: Buffer.from(original).toString('base64'),
  });
  await call('edit_chapter', {
    id,
    version: 1,
    index: 1,
    title: 'New title',
    content: 'New words.',
  });
  await publish(id);
  assert.equal(db.edition(id).format, 'epub');
  assert.equal(db.layout(id, 2).pages[1][1].runs[0].target, 1);
  assert.equal(pageText(db.layout(id, 2).pages[0]), 'New title\n\nNew words.');
  assert.deepEqual(db.source(id, 1), Buffer.from(original));
  assert.deepEqual(unzipSync(db.source(id, 2))['b.xhtml'], unzipSync(original)['b.xhtml']);
  await call('append_chapter', { id, version: 2, title: 'Three', content: 'The end.' });
  await publish(id);
  const key = db.edition(id).cover!.split('/').at(-1)!;
  assert.deepEqual(db.asset(id, 3, key).data, image);
  assert.equal((await call('read_chapter', { id, index: 3 })).content, 'The end.');
});
