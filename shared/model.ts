export const formats = ['html', 'markdown', 'text', 'epub'] as const;
export type Format = (typeof formats)[number];

export interface Publication {
  title?: string;
  author?: string;
  tags?: string[];
  format: Format;
  content: string; // UTF-8 text, or base64 for EPUB
  cover?: string; // raster data URL
  note?: string;
}

export const style = {
  bold: 1,
  italic: 2,
  code: 4,
  superscript: 8,
  strike: 16,
  subscript: 32,
  highlight: 64,
};

export interface Run {
  text: string;
  style?: number;
  href?: string; // external http(s) or mailto
  target?: number; // internal page, starting at one
  targetBlock?: number;
  targetOffset?: number;
}

export interface Block {
  kind: 'heading' | 'paragraph' | 'quote' | 'pre' | 'item' | 'rule' | 'image';
  runs: Run[];
  level?: number;
  image?: string;
  continued?: boolean;
  continues?: boolean;
}

export interface Chapter {
  title: string;
  page: number;
  level: number;
}

export interface Layout {
  pages: Block[][];
  chapters: Chapter[];
  language: string;
}

export interface Progress {
  page: number;
  part: number;
  updated: number;
  finished: boolean;
}

export interface Edition {
  version: number;
  title: string;
  author: string;
  language: string;
  format: Format;
  note: string;
  added: number;
  pageCount: number;
  excerpt: string;
  cover: string | null;
  progress: Progress | null;
}

export interface Book {
  id: string;
  tags: string[];
  sample: boolean;
  editions: Edition[]; // newest first
}

export interface Bookmark {
  bookId: string;
  version: number;
  page: number;
  excerpt: string;
  added: number;
}

export interface Library {
  books: Book[];
  bookmarks: Bookmark[];
  secured: boolean;
  sessionExpires?: number;
  access?: { mcp: boolean; feed: boolean };
}

export function pageText(blocks: Block[]) {
  return blocks.map((block) => block.runs.map((run) => run.text).join('')).join('\n\n');
}

export function snippet(blocks: Block[], size = 180) {
  const text =
    pageText(blocks.filter((b) => b.kind !== 'heading'))
      .replace(/\s+/g, ' ')
      .trim() || pageText(blocks).trim();
  return text.length > size ? text.slice(0, size).replace(/\s+\S*$/, '') + '…' : text;
}

export function percentage(edition: Edition) {
  if (!edition.progress) return 0;
  if (edition.progress.finished) return 100;
  return Math.min(99, Math.round(((edition.progress.page - 1) * 100) / edition.pageCount));
}

export function readPath(id: string, version: number, page = 1, part = 0) {
  return `/read/${encodeURIComponent(id)}/${version}/${page}${part ? '?part=' + part : ''}`;
}

export function contentPath(id: string, version: number) {
  return `/api/books/${encodeURIComponent(id)}/versions/${version}`;
}

export function sameTag(a: string, b: string) {
  return a.normalize('NFKC').toLowerCase() === b.normalize('NFKC').toLowerCase();
}

export function uniqueTags(tags: string[]) {
  const list: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim().normalize('NFC');
    if (tag && !list.some((t) => sameTag(t, tag))) list.push(tag);
  }
  return list;
}
