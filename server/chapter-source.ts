import { Buffer } from 'buffer';
import { zipSync, type Zippable } from 'fflate';
import { marked } from 'marked';
import { parse, parseFragment, serialize, type DefaultTreeAdapterMap } from 'parse5';
import type { Format, Publication } from '../shared/model.ts';
import type { ChapterPart } from './chapters.ts';
import { excluded, plainText } from './content.ts';
import { readEpub, type Section } from './epub.ts';
import { invalid } from './validation.ts';

interface Change {
  format: 'markdown' | 'html' | 'text';
  title?: string;
  content?: string;
}
const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const md = (s: string) => marked.parse(s, { async: false });
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}_ -]/gu, '')
    .replace(/ +/g, '-');

// Preserve incoming links to a renamed heading across successive revisions.
function aliases(source: string, oldTitle: string) {
  const ids = new Set(
    Array.from(source.matchAll(/<span id="([\p{L}\p{N}\p{M}_-]+)"><\/span>/gu), (m) => m[1]),
  );
  const old = slug(oldTitle);
  if (old) ids.add(old);
  return [...ids].map((id) => '<span id="' + id + '"></span>').join('');
}

function bodyMarkup({ format, content }: Change) {
  if (content === undefined) return '';
  const html =
    format === 'text'
      ? content
          .trim()
          .split(/\n\s*\n/)
          .map((p) => '<p>' + escape(p).replaceAll('\n', '<br>') + '</p>')
          .join('\n')
      : format === 'markdown'
        ? md(content)
        : content;
  // Balance tags inside the new fragment before inserting it into the book.
  return serialize(parseFragment(html)).replace(/<(br|hr|img)(\s[^>]*)?>/gi, '<$1$2 />');
}

// For ordinary Markdown and text, splice the original source. Recognize real
// Markdown headings with the parser, so a fenced example cannot split a chapter.
type Span = { start: number; end: number };
function headingSpans(source: string, markdown: boolean) {
  const spans: Span[] = [];
  if (markdown) {
    let cursor = 0;
    for (const token of marked.lexer(source)) {
      const start = source.indexOf(token.raw, cursor);
      if (start < 0) return null;
      cursor = start + token.raw.length;
      if (token.type === 'heading') spans.push({ start, end: cursor });
    }
  } else {
    for (const m of source.matchAll(
      /(?:^|\n[ \t]*\n+)((?:chapter|part|book)\s+[^\n]{1,100})(?=\n[ \t]*\n|$)/gi,
    ))
      spans.push({ start: m.index + m[0].length - m[1].length, end: m.index + m[0].length });
  }
  return spans;
}

function spliceText(
  source: string,
  markdown: boolean,
  chapters: ChapterPart[],
  anchor: ChapterPart,
  append: boolean,
  change: Change,
) {
  const crlf = source.includes('\r\n');
  const text = source.replace(/\r\n?/g, '\n');
  const spans = headingSpans(text, markdown);
  if (!spans) return;
  if (!chapters[0].level) spans.unshift({ start: 0, end: 0 });
  if (spans.length !== chapters.length) return;
  const { title, content, format } = change;
  if (
    !markdown &&
    ((title && !/^(?:chapter|part|book) +[^\n]{1,100}$/i.test(title)) ||
      (content && format !== 'text'))
  )
    return;
  const { start, end } = spans[anchor.index - 1];
  const next = spans[anchor.index]?.start ?? text.length;
  const heading = title
    ? markdown
      ? '#'.repeat(anchor.level || 2) +
        ' ' +
        (append || !anchor.level ? '' : aliases(text.slice(start, end), anchor.title)) +
        title.replace(/[!-/:-@[-`{-~]/g, '\\$&')
      : title
    : null;
  const body =
    content === undefined
      ? undefined
      : !markdown || format === 'markdown'
        ? content
        : bodyMarkup(change);
  let result: string;
  if (append)
    result = text.slice(0, next) + '\n\n' + heading + '\n\n' + body + '\n\n' + text.slice(next);
  else {
    const prefix = heading ? text.slice(0, start) + heading + '\n\n' : text.slice(0, end);
    result =
      prefix +
      (body === undefined ? text.slice(end, next) : '\n\n' + body + '\n\n') +
      text.slice(next);
  }
  return crlf ? result.replace(/\r?\n/g, '\r\n') : result;
}

type Element = DefaultTreeAdapterMap['element'];
interface Marker {
  section: number;
  start: number;
  end: number;
  innerStart: number;
  innerEnd: number;
  parents: Element[];
}

// Track tag ranges in the original source. This keeps the rest of an HTML
// document, or the other files of an EPUB, byte-for-byte intact.
function scan(section: Section, number: number, markers: Marker[]) {
  const doc = parse(section.html, { sourceCodeLocationInfo: true });
  const root = doc.childNodes.find((n) => 'tagName' in n && n.tagName === 'html') as Element;
  const body = root.childNodes.find((n) => 'tagName' in n && n.tagName === 'body') as Element;
  function walk(parent: Element, parents: Element[]) {
    for (const node of parent.childNodes) {
      if (!('tagName' in node) || excluded(node)) continue;
      const loc = node.sourceCodeLocation;
      if (/^h[1-6]$/.test(node.tagName) && loc?.startTag) {
        markers.push({
          section: number,
          start: loc.startOffset,
          end: loc.endOffset,
          innerStart: loc.startTag.endOffset,
          innerEnd: loc.endTag?.startOffset ?? loc.endOffset,
          parents,
        });
      }
      if (node.childNodes.length) walk(node, [...parents, node]);
    }
  }
  walk(body, []);
  const loc = body.sourceCodeLocation;
  return {
    start: loc?.startTag?.endOffset ?? body.childNodes[0]?.sourceCodeLocation?.startOffset ?? 0,
    end:
      loc?.endTag?.startOffset ??
      root.sourceCodeLocation?.endTag?.startOffset ??
      section.html.length,
  };
}

function patchHtml(
  sections: Section[],
  chapters: ChapterPart[],
  anchor: ChapterPart,
  append: boolean,
  change: Change,
) {
  const markers: Marker[] = [];
  const bounds = sections.map((s, i) => scan(s, i, markers));
  if (!chapters[0].level) {
    const pos = bounds[0].start;
    markers.unshift({
      section: 0,
      start: pos,
      end: pos,
      innerStart: pos,
      innerEnd: pos,
      parents: [],
    });
  }
  if (markers.length !== chapters.length)
    throw invalid('Cannot safely isolate this chapter in the source markup.');
  const here = markers[anchor.index - 1];
  const next = markers[anchor.index];
  const title = escape(change.title || '');
  const tag = 'h' + (anchor.level || 2);
  const heading = '<' + tag + '>' + title + '</' + tag + '>';
  const content = bodyMarkup(change);
  if (append) {
    const file = next?.section ?? sections.length - 1;
    const section = sections[file];
    let pos = next?.start ?? bounds[file].end;
    // Insert before a section wrapper when the next heading is its first child.
    for (const parent of next?.parents.slice().reverse() ?? []) {
      const loc = parent.sourceCodeLocation;
      if (!loc?.startTag || section.html.slice(loc.startTag.endOffset, pos).trim()) break;
      pos = loc.startOffset;
    }
    section.html = section.html.slice(0, pos) + heading + content + section.html.slice(pos);
    return;
  }
  const last = next?.section ?? sections.length - 1;
  if (change.content !== undefined) {
    for (let i = here.section; i <= last; i++) {
      const { html } = sections[i];
      const first = i === here.section;
      const start = first ? here.end : bounds[i].start;
      const end = i === next?.section ? next.start : bounds[i].end;
      // Keep wrappers for the two headings, even across nested sections.
      const left = first ? here.parents : [];
      const right = i === next?.section ? next.parents : [];
      let common = 0;
      while (left[common] && left[common] === right[common]) common++;
      const closes = left
        .slice(common)
        .reverse()
        .map((n) => n.sourceCodeLocation?.endTag);
      const opens = right.slice(common).map((n) => n.sourceCodeLocation?.startTag);
      const bridge = [...closes, ...opens]
        .map((t) => (t ? html.slice(t.startOffset, t.endOffset) : ''))
        .join('');
      if (end < start) throw invalid('Cannot safely isolate this chapter.');
      sections[i].html = html.slice(0, start) + (first ? content : '') + bridge + html.slice(end);
    }
  }
  if (change.title) {
    const section = sections[here.section];
    const renamed =
      aliases(section.html.slice(here.innerStart, here.innerEnd), anchor.title) + title;
    section.html =
      section.html.slice(0, here.innerStart) +
      (anchor.level ? renamed : heading) +
      section.html.slice(here.innerEnd);
  }
}

export async function reviseSource(
  bytes: Uint8Array,
  format: Format,
  chapters: ChapterPart[],
  anchor: ChapterPart,
  append: boolean,
  change: Change,
): Promise<Publication> {
  if (format === 'epub') {
    const epub = await readEpub(Buffer.from(bytes));
    if (new Set(epub.sections.map((s) => s.path)).size !== epub.sections.length)
      throw invalid('An EPUB spine file is reused. Cannot edit just one chapter safely.');
    patchHtml(epub.sections, chapters, anchor, append, change);
    for (const { path, html } of epub.sections) epub.files.set(path, Buffer.from(html));
    const files: Zippable = Object.create(null);
    files.mimetype = [Buffer.from('application/epub+zip'), { level: 0 }];
    for (const [path, data] of epub.files) if (path !== 'mimetype') files[path] = data;
    return { format, content: Buffer.from(zipSync(files)).toString('base64') };
  }
  const source = new TextDecoder().decode(bytes);
  if (format === 'markdown' || format === 'text') {
    const content = spliceText(source, format === 'markdown', chapters, anchor, append, change);
    if (content !== undefined) return { format, content };
  }
  // Plain text only supports a small set of headings. When a change needs
  // richer structure, carry the current rendered source into an HTML edition.
  const html = format === 'markdown' ? md(source) : format === 'text' ? plainText(source) : source;
  const sections = [{ path: '', html }];
  patchHtml(sections, chapters, anchor, append, change);
  return { format: 'html', content: sections[0].html };
}
