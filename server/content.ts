import { createHash } from 'node:crypto';
import { marked } from 'marked';
import { parse, type DefaultTreeAdapterMap } from 'parse5';
import { style, type Block, type Publication, type Run } from '../shared/model.ts';
import { internalPath, readEpub, type Section } from './epub.ts';
import { paginate } from './paginate.ts';
import { invalid } from './validation.ts';

type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];
export interface SourceRun extends Run {
  internal?: string;
}
export interface SourceBlock extends Block {
  runs: SourceRun[];
  anchors: { key: string; offset: number }[];
}
export interface Asset {
  data: Buffer;
  mime: string;
}

const discarded = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'object',
  'embed',
  'iframe',
  'canvas',
  'audio',
  'video',
  'input',
  'textarea',
  'select',
  'button',
  'svg',
  'math',
  'head',
  'base',
  'link',
  'meta',
]);
const boundaries = new Set([
  'div',
  'article',
  'section',
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hgroup',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'figure',
  'figcaption',
  'aside',
  'main',
  'header',
  'footer',
  'dl',
  'dt',
  'dd',
  'address',
  'table',
  'tr',
  'details',
  'summary',
]);
const styles: Record<string, number> = {
  strong: style.bold,
  b: style.bold,
  em: style.italic,
  i: style.italic,
  cite: style.italic,
  code: style.code,
  kbd: style.code,
  sup: style.superscript,
  sub: style.subscript,
  del: style.strike,
  s: style.strike,
};

function attribute(node: Element, name: string) {
  return node.attrs.find((a) => a.name === name)?.value;
}

export function excluded(node: Element) {
  return (
    discarded.has(node.tagName) ||
    attribute(node, 'hidden') !== undefined ||
    attribute(node, 'aria-hidden') === 'true'
  );
}

function rasterMime(data: Buffer) {
  if (data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP')
    return 'image/webp';
  if (/^GIF8[79]a/.test(data.toString('ascii', 0, 6))) return 'image/gif';
}

function dataUri(value: string) {
  const match = /^data:image\/(?:jpeg|png|webp|gif);base64,([a-z0-9+/=\s]+)$/i.exec(value);
  return match ? Buffer.from(match[1], 'base64') : undefined;
}

function link(value: string, path: string): Pick<SourceRun, 'href' | 'internal'> {
  const href = value.trim();
  if (!href || href.length > 2048) return {};
  if (/^(?:https?:\/\/|mailto:)/i.test(href)) {
    try {
      return { href: new URL(href).href };
    } catch {
      return {};
    }
  }
  const file = internalPath(path, href);
  if (!file && !href.startsWith('#')) return {};
  const hash = href.indexOf('#');
  let fragment = hash >= 0 ? href.slice(hash + 1) : '';
  try {
    fragment = decodeURIComponent(fragment);
  } catch {
    return {};
  }
  return { internal: file + '#' + fragment };
}

interface Context {
  kind: Block['kind'];
  level?: number;
  style?: number;
  href?: string;
  internal?: string;
  list?: { next?: number };
}

function extract(sections: Section[], files: Map<string, Buffer>) {
  const blocks: SourceBlock[] = [];
  const assets = new Map<string, Asset>();
  let assetSize = 0;
  function addAsset(data?: Buffer) {
    if (!data) return;
    const mime = rasterMime(data);
    if (!mime) return;
    const id = createHash('sha256').update(data).digest('hex');
    if (assets.has(id)) return id;
    assetSize += data.length;
    if (assetSize > 24 * 1024 * 1024) throw invalid('Embedded images exceed 24 MiB.');
    assets.set(id, { data, mime });
    return id;
  }

  let title = '',
    author = '',
    language = '';
  let runs: SourceRun[] = [],
    anchors: { key: string; offset: number }[] = [];
  let kind: Block['kind'] = 'paragraph';
  let level: number | undefined;
  let nodeCount = 0;
  let characters = 0;
  let sourcePath = '';
  const slugs = new Map<string, number>();
  function anchor(key: string) {
    anchors.push({ key, offset: characters });
  }

  function flush() {
    if (kind !== 'pre') {
      while (runs.length) {
        const last = runs.at(-1)!;
        last.text = last.text.trimEnd();
        if (last.text) break;
        runs.pop();
      }
    }
    if (!runs.length) return;
    if (kind === 'heading') {
      // Give links in Markdown the same fragment targets as HTML heading IDs.
      const slug = runs
        .map((r) => r.text)
        .join('')
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\p{M}_ -]/gu, '')
        .replace(/ +/g, '-');
      const base = sourcePath + '#' + slug;
      const count = slugs.get(base) || 0;
      if (slug) anchors.push({ key: base + (count ? '-' + count : ''), offset: 0 });
      slugs.set(base, count + 1);
    }
    blocks.push({ kind, runs, level, anchors });
    runs = [];
    anchors = [];
    characters = 0;
    if (blocks.length > 100_000) throw invalid('Too many paragraphs in this book.');
  }

  function append(value: string, ctx: Context, br = false) {
    let text = value;
    const previous = runs.at(-1);
    if (ctx.kind !== 'pre' && !br) {
      text = value.replace(/[\t\r\n ]+/g, ' ');
      if (!previous || /[\n ]$/.test(previous.text)) text = text.replace(/^ /, '');
    }
    if (!text) return;
    characters += text.length;
    if (!previous) {
      kind = ctx.kind;
      level = ctx.level;
    }
    const { style, href, internal } = ctx;
    if (
      previous &&
      previous.style === style &&
      previous.href === href &&
      previous.internal === internal
    ) {
      previous.text += text;
    } else {
      runs.push({ text, style, href, internal });
    }
  }

  for (const { html, path } of sections) {
    sourcePath = path;
    anchor(path + '#');
    const document = parse(html);
    const root = document.childNodes.find((n) => 'tagName' in n && n.tagName === 'html') as Element;
    const head = root.childNodes.find((n) => 'tagName' in n && n.tagName === 'head') as Element;
    const body = root.childNodes.find((n) => 'tagName' in n && n.tagName === 'body');
    if (!body) continue;
    language ||= attribute(root, 'lang') || '';
    for (const child of head?.childNodes ?? []) {
      if (!('tagName' in child)) continue;
      const first = child.childNodes[0];
      if (child.tagName === 'title' && first && 'value' in first) title ||= first.value.trim();
      if (child.tagName === 'meta' && attribute(child, 'name') === 'author')
        author ||= attribute(child, 'content') || '';
    }

    function walk(node: Node, parent: Context, depth: number) {
      if (++nodeCount > 500_000 || depth > 180) throw invalid('This document is too complex.');
      if ('value' in node) {
        append(node.value, parent);
        return;
      }
      if (!('tagName' in node)) return;
      const tag = node.tagName;
      if (excluded(node)) return;
      const boundary = boundaries.has(tag);
      const firstItemParagraph =
        tag === 'p' &&
        parent.kind === 'item' &&
        runs.length === 1 &&
        /^(?:•|[0-9]+\.) $/.test(runs[0].text);
      if (boundary && !firstItemParagraph) flush();
      const id = attribute(node, 'id') || (tag === 'a' && attribute(node, 'name'));
      if (id) anchor(path + '#' + id);

      const ctx = { ...parent };
      if (/^h[1-6]$/.test(tag)) {
        ctx.kind = 'heading';
        ctx.level = Number(tag[1]);
      }
      if (tag === 'blockquote') ctx.kind = 'quote';
      if (tag === 'pre') ctx.kind = 'pre';
      if (tag === 'ul') ctx.list = {};
      if (tag === 'ol')
        ctx.list = { next: Number.parseInt(attribute(node, 'start') || '1', 10) || 1 };
      if (tag === 'li') {
        ctx.kind = 'item';
        append(ctx.list?.next !== undefined ? ctx.list.next++ + '. ' : '• ', ctx);
      }
      if ((tag === 'td' || tag === 'th') && runs.length) append('  ·  ', ctx);
      if (tag === 'a') Object.assign(ctx, link(attribute(node, 'href') || '', path));
      if (Object.hasOwn(styles, tag)) ctx.style = (ctx.style || 0) | styles[tag];
      if (tag === 'br') append('\n', ctx, true);
      if (tag === 'hr' || tag === 'img') {
        const src = attribute(node, 'src') || '';
        const alt = attribute(node, 'alt') || '';
        const image =
          tag === 'img' ? addAsset(dataUri(src) ?? files.get(internalPath(path, src))) : undefined;
        if (tag === 'hr' || image) {
          flush();
          blocks.push({
            kind: image ? 'image' : 'rule',
            runs: alt ? [{ text: alt }] : [],
            image,
            anchors,
          });
          anchors = [];
        } else if (alt) {
          append(alt, ctx);
        }
      }
      for (const child of node.childNodes) walk(child, ctx, depth + 1);
      if (boundary) flush();
    }
    walk(body, { kind: 'paragraph' }, 0);
    flush();
  }
  return { blocks, title, author, language, assets, addAsset };
}

export function plainText(input: string) {
  const text = input.trim().replace(/\r\n?/g, '\n');
  return text
    .split(/\n[ \t]*\n+/)
    .map((p) => {
      const tag = /^(?:chapter|part|book)\s+[^\n]{1,100}$/i.test(p) ? 'h2' : 'p';
      return (
        '<' +
        tag +
        '>' +
        p
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;')
          .replaceAll('\n', '<br>') +
        '</' +
        tag +
        '>'
      );
    })
    .join('');
}

export async function prepare(input: Publication) {
  const { format, content } = input;
  const bytes = Buffer.from(content, format === 'epub' ? 'base64' : 'utf8');
  if (bytes.length > (format === 'epub' ? 20 : 8) * 1024 * 1024)
    throw invalid('Choose a smaller book. Text is limited to 8 MiB and EPUBs to 20 MiB.');
  const epub = format === 'epub' ? await readEpub(bytes) : null;
  const html =
    format === 'markdown'
      ? marked.parse(content, { async: false })
      : format === 'text'
        ? plainText(content)
        : content;
  const doc = extract(epub?.sections ?? [{ path: '', html }], epub?.files ?? new Map());
  if (!doc.blocks.some((b) => b.kind !== 'rule'))
    throw invalid('No readable text or embedded images found.');
  const heading = doc.blocks
    .find((b) => b.kind === 'heading')
    ?.runs.map((r) => r.text)
    .join('');
  const title = (input.title || epub?.title || doc.title || heading || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 240);
  if (!title) throw invalid('Give your book a title.');
  const author = (input.author || epub?.author || doc.author || 'Unknown author')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 180);
  const language = (epub?.language || doc.language || 'en').slice(0, 40);
  const cover = doc.addAsset(input.cover ? dataUri(input.cover) : epub?.cover);
  if (input.cover && !cover) throw invalid('Use a JPEG, PNG, GIF or WebP cover.');
  const layout = paginate(doc.blocks, language);
  return { title, author, layout, bytes, assets: doc.assets, cover };
}
export type Prepared = Awaited<ReturnType<typeof prepare>>;
