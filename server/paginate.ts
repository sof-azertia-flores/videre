import { type Block, type Chapter, type Layout, style } from '../shared/model.ts';
import type { SourceBlock, SourceRun } from './content.ts';
import { invalid } from './validation.ts';

// A logical page is a property of the edition. Estimate measure in em units,
// never browser pixels, and store the result when publishing. Device layout
// can show a page in multiple columns without changing the book's addresses.
const WIDTH = 25;
const LINES = 21;
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

function advance(ch: string) {
  if (" iIl.,:;!'|".includes(ch)) return 0.27;
  if ('jfrt()[]'.includes(ch)) return 0.36;
  if ('mMwW@%—'.includes(ch)) return 0.86;
  if (ch >= 'A' && ch <= 'Z') return 0.68;
  if (ch.codePointAt(0)! >= 0x2e80) return 1;
  if (/\p{M}/u.test(ch)) return 0;
  return 0.51;
}

function wrap(block: SourceBlock) {
  const width =
    block.kind === 'heading' ? WIDTH / 1.65 : block.kind === 'quote' ? WIDTH - 3 : WIDTH;
  const lines: SourceRun[][] = [[]];
  let used = 0;
  let previous: SourceRun | undefined;
  function newline() {
    lines.push([]);
    previous = undefined;
    used = 0;
  }
  function append(run: SourceRun, text: string, length: number) {
    const line = lines.at(-1)!;
    if (run === previous) line.at(-1)!.text += text;
    else line.push({ ...run, text });
    used += length;
    previous = run;
  }
  for (const run of block.runs) {
    const fixed = block.kind === 'pre' || (run.style || 0) & style.code;
    for (const match of run.text.matchAll(/\n|[^\S\n]+|[^\s]+/gu)) {
      const token = match[0];
      if (token === '\n') {
        append(run, token, 0);
        newline();
        continue;
      }
      let length = 0;
      for (const char of token) length += fixed ? 0.58 : advance(char);
      if (length > width) {
        // Never split a surrogate pair, a combining sequence or an emoji.
        for (const { segment } of graphemes.segment(token)) {
          const size = fixed ? 0.58 : advance(segment);
          if (used + size > width) newline();
          append(run, segment, size);
        }
      } else {
        if (used && used + length > width && token.trim()) newline();
        append(run, token, length);
      }
    }
  }
  if (!lines.at(-1)!.length && lines.length > 1) lines.pop();
  return lines;
}

function joinLines(lines: SourceRun[][]) {
  const runs: SourceRun[] = [];
  for (const line of lines)
    for (const run of line) {
      const last = runs.at(-1);
      if (
        last &&
        last.style === run.style &&
        last.internal === run.internal &&
        last.href === run.href
      ) {
        last.text += run.text;
      } else runs.push({ ...run });
    }
  return runs;
}

export function paginate(blocks: SourceBlock[], language: string): Layout {
  const pages: Block[][] = [[]];
  const chapters: Chapter[] = [];
  const anchors = new Map<string, { target: number; targetBlock: number; targetOffset: number }>();
  const links: SourceRun[] = [];
  let room = LINES;
  function turn() {
    if (pages.length >= 20000) throw invalid('The publication exceeds 20,000 pages.');
    pages.push([]);
    room = LINES;
  }
  for (const block of blocks) {
    const { kind, level, image } = block;
    const heading = kind === 'heading';
    const standalone = kind === 'image' || kind === 'rule';
    const lines = standalone ? [block.runs] : wrap(block);
    const lineSize = heading ? 1.5 : kind === 'image' ? 10 : kind === 'rule' ? 2 : 1;
    const gap = heading ? 2.6 : kind === 'paragraph' ? 0.15 : 0.55;
    const previous = pages.at(-1)!.at(-1);
    const major = heading && (level ?? 0) <= 2;
    const minimum = gap + Math.min(lines.length, heading ? 6 : 2) * lineSize + (heading ? 2 : 0);
    if (previous && (room < minimum || (major && previous.kind !== 'heading'))) turn();

    const destinations = block.anchors.sort((a, b) => a.offset - b.offset);
    let cursor = 0,
      offset = 0;
    if (heading) {
      const title = block.runs
        .map((r) => r.text)
        .join('')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 240);
      chapters.push({ title, page: pages.length, level: level ?? 1 });
    }
    room -= gap;
    let start = 0;
    while (start < lines.length) {
      const left = lines.length - start;
      let take = Math.max(1, Math.min(left, Math.floor(room / lineSize)));
      if (take >= 3 && left === take + 1) take--;
      const runs = joinLines(lines.slice(start, start + take));
      for (const run of runs) if (run.internal) links.push(run);
      const piece: Block = { kind, level, image, runs };
      if (start) piece.continued = true;
      start += take;
      if (start < lines.length) piece.continues = true;
      const end = offset + runs.reduce((size, r) => size + r.text.length, 0);
      while (
        cursor < destinations.length &&
        (destinations[cursor].offset < end || !piece.continues)
      ) {
        const dest = destinations[cursor++];
        if (!anchors.has(dest.key))
          anchors.set(dest.key, {
            target: pages.length,
            targetBlock: pages.at(-1)!.length,
            targetOffset: Math.max(0, dest.offset - offset),
          });
      }
      offset = end;
      pages.at(-1)!.push(piece);
      room -= take * lineSize;
      if (start < lines.length) turn();
    }
  }
  for (const run of links) {
    Object.assign(run, anchors.get(run.internal!));
    delete run.internal;
  }
  return { pages, chapters, language };
}
