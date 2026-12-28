import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { prepare } from '../server/content.ts';
import { Store } from '../server/store.ts';
import { pageText, style } from '../shared/model.ts';

test('pagination preserves unbroken CJK, graphemes, spaces and markup across logical pages', async () => {
  const long = '漢字で書かれた物語👩🏽‍🎨💡e\u0301'.repeat(470);
  const mixed = 'First and last. '.repeat(510).trim();
  const text = long + ' ' + mixed;
  const source = {
    format: 'html' as const,
    content: '<title>混在</title><p><b><em>' + text + '</em></b></p>',
  };
  const { layout } = await prepare(source);
  assert.ok(layout.pages.length > 8);
  const blocks = layout.pages.flat();
  assert.equal(
    blocks
      .flatMap((b) => b.runs)
      .map((run) => run.text)
      .join(''),
    text,
  );
  const ends = new Set(
    Array.from(new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text), (s) => s.index),
  );
  let length = 0;
  for (const block of blocks) {
    assert.ok(ends.has(length), 'break bisected a grapheme');
    length += pageText([block]).length;
    assert.ok(block.runs.every((r) => r.style === (style.bold | style.italic)));
  }
  assert.deepEqual((await prepare(source)).layout, layout);
});

test('HTML import retains safe links and ignores active elements, CSS and remote images', async () => {
  const content = `<html lang="fr"><head><meta name="author" content="A. B."><title>Texte</title></head>
    <body onload="x()"><h1>Salut</h1><style>private styles</style><p hidden>hidden</p>
    <script>bad()</script><iframe>frame</iframe><svg><title>svg title</title></svg>
    <p><a href="javascript:bad()">disabled</a> <a href="https://example.com/test?q=a&amp;b=b">safe</a>
    <a href="#cible">internal</a> <img alt="label" src="https://example.com/tracker.png"></p>
    <h2 id="cible">Où</h2><pre>  a = b;\n  x = 2</pre></body></html>`;
  const { layout, assets, title, author } = await prepare({ format: 'html', content });
  assert.equal(title, 'Texte');
  assert.equal(author, 'A. B.');
  assert.equal(layout.language, 'fr');
  const blocks = layout.pages.flat();
  assert.equal(assets.size, 0);
  assert.doesNotMatch(
    JSON.stringify(blocks),
    /bad\(|onload|javascript|hidden|styles|tracker|frame|svg title/,
  );
  assert.match(pageText(blocks), /disabled safe internal label/);
  assert.equal(
    blocks.flatMap((b) => b.runs).find((r) => r.href)?.href,
    'https://example.com/test?q=a&b=b',
  );
  assert.equal(blocks.flatMap((b) => b.runs).find((r) => r.target)?.target, 2);
  assert.equal(pageText([blocks.at(-1)!]), '  a = b;\n  x = 2');
});

test('plain text stays literal, Markdown becomes a linked, structured book', async () => {
  const text = await prepare({
    format: 'text',
    title: 'Example',
    content: 'Chapter 1\n\n<b>Text</b>\n\nChapter 2\n\nOne & two',
  });
  assert.equal(text.layout.chapters.length, 2);
  assert.match(pageText(text.layout.pages[0]), /<b>Text<\/b>/);
  const md = await prepare({
    format: 'markdown',
    content:
      '# Meadow\n\nA [field](https://example.org) of *violets*.\n\n## Afterword\n\n> A letter',
  });
  assert.equal(md.title, 'Meadow');
  assert.equal(md.layout.chapters[1].page, 2);
  assert.equal(md.layout.pages[1][1].kind, 'quote');
  assert.ok(md.layout.pages[0][1].runs.some((r) => r.style === style.italic));
  await assert.rejects(
    prepare({ format: 'html', title: 'Empty', content: '<script>noop()</script>' }),
    /No readable/,
  );
});

test('EPUB honors the spine, cover metadata, local image bytes and cross-document anchors', async () => {
  const image = readFileSync('public/icon-192.png');
  const archive = zipSync({
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8(
      '<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>',
    ),
    'OPS/book.opf': strToU8(`<package xmlns:dc="http://purl.org/dc/elements/1.1/">
        <metadata><dc:title>Island</dc:title><dc:language>es</dc:language><dc:creator>Sol</dc:creator></metadata>
        <manifest><item id="later" href="text/b.xhtml"/><item id="first" href="a.xhtml"/>
        <item id="cover" properties="cover-image" media-type="image/png" href="images/icon.png"/></manifest>
        <spine><itemref idref="first"/><itemref idref="later"/></spine></package>`),
    'OPS/text/b.xhtml': strToU8(
      '<h2 id="end">Two</h2><p>Second</p><img src="../images/icon.png" alt="A map">',
    ),
    'OPS/a.xhtml': strToU8('<h1>One</h1><a href="text/b.xhtml#end">Go</a>'),
    'OPS/images/icon.png': image,
  });
  const book = await prepare({ format: 'epub', content: Buffer.from(archive).toString('base64') });
  assert.equal(book.title, 'Island');
  assert.equal(book.author, 'Sol');
  assert.equal(book.layout.language, 'es');
  assert.equal(book.layout.pages.length, 2);
  assert.equal(book.layout.pages[0][1].runs[0].target, 2);
  assert.ok(book.cover);
  assert.equal(book.layout.pages[1][2].image, book.cover);
  assert.deepEqual(book.assets.get(book.cover)?.data, image);
  await assert.rejects(prepare({ format: 'epub', content: 'unknown' }), /EPUB/);
  const invalid = zipSync({ '../outside': strToU8('no') });
  await assert.rejects(
    prepare({ format: 'epub', content: Buffer.from(invalid).toString('base64') }),
    /EPUB/,
  );
});

test('SQLite retains independent version histories, progress, tags and bookmarks through a restart', async (t) => {
  const folder = mkdtempSync('test-videre-');
  const db = join(folder, 'books.sqlite');
  const first = new Store(db);
  const second = new Store(db);
  t.after(() => {
    second.close();
    rmSync(folder, { recursive: true, force: true });
  });
  await first.initialize(false);
  const content = '<h1>A</h1>Word<h2>B</h2>Last.';
  const { id } = await first.publish({
    title: 'Test',
    format: 'html',
    content,
    tags: ['Road', 'Hill', 'hill'],
  });
  first.saveProgress(id, 1, { page: 2, part: 1, finished: false });
  first.bookmark(id, 1, 2, true);
  first.bookmark(id, 1, 2, true);
  const unchanged = first.layout(id, 1);
  await Promise.all([
    first.publish({ format: 'text', content: 'New' }, id),
    second.publish({ format: 'markdown', content: 'Later' }, id),
  ]);
  first.close();
  await second.initialize(true);
  assert.equal(second.books().length, 1);
  assert.equal(second.bookmarks().length, 1);
  assert.equal(second.bookmarks()[0].excerpt, 'Last.');
  assert.equal(second.edition(id, 1).progress!.page, 2);
  assert.equal(second.edition(id, 2).progress, null);
  assert.equal(second.edition(id).version, 3);
  assert.deepEqual(second.layout(id, 1), unchanged);
  assert.equal(second.source(id, 1).toString(), content);
  second.renameTag('ROAD', 'Hill');
  assert.deepEqual(second.book(id).tags, ['Hill']);
  second.renameTag('hill', null);
  assert.deepEqual(second.book(id).tags, []);
  assert.throws(() => second.bookmark(id, 1, 0, true));
  assert.throws(() => second.saveProgress(id, 1, { page: 10, part: 0, finished: false }));
  await assert.rejects(second.publish({ format: 'html', content: '<script>bad</script>' }, id));
  assert.equal(second.edition(id).version, 3);
  second.remove(id);
  assert.deepEqual(second.bookmarks(), []);
  assert.throws(() => second.layout(id, 1));
});

test('Markdown fragments use heading slugs and long inline anchors land on the right logical page', async () => {
  const text = 'wood and water '.repeat(190);
  const { layout } = await prepare({
    format: 'markdown',
    content:
      '# Lake\n\n[Next](#two-hills) [Dock](#dock)\n\n## Two Hills\n\n' +
      text +
      '<span id="dock">Pier</span> below.',
  });
  const links = layout.pages[0].flatMap((b) => b.runs).filter((r) => r.target);
  assert.equal(links[0].target, 2);
  const end = links[1];
  assert.ok(end.target && end.target > 2);
  const block = layout.pages[end.target - 1][end.targetBlock!];
  assert.equal(pageText([block]).slice(end.targetOffset), 'Pier below.');
});

test('search crosses a block, an inline formatting boundary, and a page split literally', async () => {
  const { searchPages, withHighlight } = await import('../shared/search.ts');
  const pages = [
    [
      {
        kind: 'paragraph' as const,
        continues: true,
        runs: [{ text: 'Rain ' }, { text: 'or ', style: style.bold }, { text: 'shine, ' }],
      },
    ],
    [
      { kind: 'paragraph' as const, continued: true, runs: [{ text: 'the $5.00 train' }] },
      { kind: 'paragraph' as const, runs: [{ text: 'arrives.' }] },
    ],
  ];
  const phrase = 'OR shine, the $5.00';
  assert.equal(searchPages(pages, phrase)[0].page, 1);
  assert.equal(searchPages(pages, '5.00 train   arrives.')[0].page, 2);
  assert.equal(searchPages(pages, '$5.00 [').length, 0);
  const marked = pages
    .flatMap((_, i) => withHighlight(pages, i, phrase))
    .flatMap((b) => b.runs)
    .filter((r) => (r.style || 0) & style.highlight);
  assert.equal(marked.map((r) => r.text).join(''), 'or shine, the $5.00');
  assert.equal(marked[0].style, style.bold | style.highlight);
});
