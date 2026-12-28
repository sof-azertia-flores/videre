import { readPath, sameTag, type Book } from '../shared/model.ts';

function xml(value: string) {
  return value
    .replace(/[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function rss(books: Book[], origin: string, tag?: string) {
  // Feed readers often interpret the description as HTML after decoding XML.
  // Encode untrusted description text once for each layer.
  const url = new URL('/rss.xml', origin);
  if (tag) url.searchParams.set('tag', tag);
  const title = tag ? 'Videre — ' + tag : 'Videre';
  const entries = books
    .filter((b) => !tag || b.tags.some((t) => sameTag(t, tag)))
    .flatMap((b) => b.editions.map((e) => ({ id: b.id, tags: b.tags, e })))
    .sort((a, b) => b.e.added - a.e.added)
    .slice(0, 100);
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">
<channel>
<title>${xml(title)}</title>
<link>${xml(origin)}/</link>
<atom:link href="${xml(url.href)}" rel="self" type="application/rss+xml"/>
<description>New books and editions in your Videre library.</description>
${entries
  .map(
    ({ id, tags, e }) => `<item>
<title>${xml(e.title)}${e.version > 1 ? ' (v' + e.version + ')' : ''}</title>
<link>${xml(origin + readPath(id, e.version))}</link>
<guid isPermaLink="false">videre:${xml(id)}:v${e.version}</guid>
<pubDate>${new Date(e.added).toUTCString()}</pubDate>
<dc:creator>${xml(e.author)}</dc:creator>
<description>${xml(xml(e.note || e.excerpt))}</description>
${tags.map((t) => '<category>' + xml(t) + '</category>').join('')}
</item>`,
  )
  .join('\n')}
</channel>
</rss>`;
}
