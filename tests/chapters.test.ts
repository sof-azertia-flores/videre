import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
  return { db, client, call };
}

test('MCP searches, reads, revises and inserts a single chapter at a time', async (t) => {
  const { db, client, call } = await library(t);
  const tools = (await client.listTools()).tools;
  for (const name of ['search_chapters', 'read_chapter', 'edit_chapter', 'append_chapter'])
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
  assert.equal(edited.version, 2);
  assert.equal(db.edition(id).note, 'Update');
  assert.equal(db.edition(id).author, 'Author');
  assert.deepEqual(db.book(id).tags, ['Atlas']);
  assert.equal(db.edition(id, 1).progress?.page, 1);
  assert.equal(db.bookmarks()[0].version, 1);
  assert.equal(db.source(id, 1).toString(), content);
  assert.match(db.source(id, 2).toString(), /A new \*\*story\*\*/);
  assert.equal(
    (await call('read_chapter', { id, index: 2, version: 1 })).content,
    'A purple flower.',
  );
  assert.equal((await call('read_chapter', { id, index: 2 })).content, 'A new story.');
  const insertion = await call('append_chapter', {
    id,
    version: 2,
    afterIndex: 1,
    title: 'Between',
    content: 'Intermission.',
  });
  assert.equal(insertion.index, 2);
  assert.equal(insertion.version, 3);
  await call('edit_chapter', { id, version: 3, index: 3, title: 'Another title' });
  assert.equal((await call('read_chapter', { id, index: 3 })).content, 'A new story.');
  assert.equal(db.layout(id, 4).pages[0][1].runs[0].target, 3);
  const end = await call('append_chapter', { id, version: 4, title: 'Last', content: 'Thanks.' });
  assert.equal(end.index, 5);
  const outline = chapterIndex(db.layout(id, 5));
  assert.deepEqual(
    outline.map((c) => c.title),
    ['One', 'Between', 'Another title', 'Three', 'Last'],
  );
  assert.deepEqual((await call('get_book', { id })).chapters, outline);
  assert.equal((await call('search_book', { id, query: 'Intermission' })).version, 5);
  for (const input of [
    { version: 1, index: 1, content: 'stale' },
    { version: 5, index: 2, content: '## Also a heading\n\nText' },
    { version: 5, index: 2, content: '<h2>Another</h2>', format: 'html' },
    { version: 5, index: 2, content: ' ' },
    { version: 5, index: 0, title: 'Bad' },
    { version: 5, index: 99, title: 'Bad' },
    { version: 5, index: 1 },
    { index: 1, title: 'Missing version' },
  ])
    await call('edit_chapter', { id, ...input }, true);
  await call(
    'append_chapter',
    { id, version: 5, afterIndex: 8, title: 'No', content: 'Invalid' },
    true,
  );
  await call('append_chapter', { id, version: 5, title: 'No', content: 'Body\n\n### Extra' }, true);
  await call('publish_book', { id, format: 'markdown', content: '# Entire book' }, true);
  assert.equal(db.books().length, 1);
  assert.equal(db.edition(id).version, 5);
});

test('editing cannot silently remove another chapter’s link destination', async (t) => {
  const { db, call } = await library(t);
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
  assert.equal(db.edition(id).version, 2);
});

test('HTML chapters can share pages and wrappers, and one can span many pages', async (t) => {
  const { db, call } = await library(t);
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
  const { db, call } = await library(t);
  const { id } = await db.publish({
    format: 'text',
    title: 'Notes',
    content: 'Notes without a heading.',
  });
  assert.equal((await call('read_chapter', { id, index: 1 })).content, 'Notes without a heading.');
  await call('append_chapter', { id, version: 1, title: 'Chapter 2', content: 'The second part.' });
  assert.equal(db.edition(id).format, 'text');
  const racing = await Promise.allSettled(
    ['New', 'Other'].map((content) =>
      chapterTool(db, 'edit_chapter', { id, version: 2, index: 1, content }),
    ),
  );
  assert.equal(racing.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(db.edition(id).version, 3);
  assert.equal((await call('read_chapter', { id, index: 2 })).content, 'The second part.');
  await call('append_chapter', { id, version: 3, title: 'Conclusion', content: 'The end.' });
  assert.equal(db.edition(id).format, 'html');
  assert.equal((await call('read_chapter', { id, index: 3 })).content, 'The end.');
});

test('EPUB edits retain spine links, images and cover, with the original still downloadable', async (t) => {
  const { db, call } = await library(t);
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
  assert.equal(db.edition(id).format, 'epub');
  assert.equal(db.layout(id, 2).pages[1][1].runs[0].target, 1);
  assert.equal(pageText(db.layout(id, 2).pages[0]), 'New title\n\nNew words.');
  assert.deepEqual(db.source(id, 1), Buffer.from(original));
  assert.deepEqual(unzipSync(db.source(id, 2))['b.xhtml'], unzipSync(original)['b.xhtml']);
  await call('append_chapter', { id, version: 2, title: 'Three', content: 'The end.' });
  const key = db.edition(id).cover!.split('/').at(-1)!;
  assert.deepEqual(db.asset(id, 3, key).data, image);
  assert.equal((await call('read_chapter', { id, index: 3 })).content, 'The end.');
});
