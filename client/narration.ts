import type { Layout } from '../shared/model.ts';

export interface ListeningPosition {
  page: number;
  block: number;
  offset: number;
}

export interface Passage extends ListeningPosition {
  text: string;
}

// Short utterances let mobile engines pause and restart reliably. Keep offsets
// in the original block so markup and the size of the screen don't matter.
export function narration(layout: Layout) {
  let sentences: Intl.Segmenter | undefined;
  if (typeof Intl.Segmenter === 'function') {
    try {
      sentences = new Intl.Segmenter(layout.language, { granularity: 'sentence' });
    } catch {
      sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });
    }
  }
  let cachedPage = 0;
  let cached: Passage[] = [];
  function passages(page: number) {
    if (cachedPage === page) return cached;
    const result: Passage[] = [];
    for (const [block, part] of layout.pages[page - 1].entries()) {
      const value = part.runs.map((r) => r.text).join('');
      if (!value.trim() || part.kind === 'rule') continue;
      for (const { index, segment } of sentences?.segment(value) ?? [
        { index: 0, segment: value },
      ]) {
        let start = 0;
        while (start < segment.length) {
          let end = Math.min(start + 190, segment.length);
          if (end < segment.length) {
            const space = segment.lastIndexOf(' ', end);
            if (space > start + 80) end = space;
            else if (/[\ud800-\udbff]/.test(segment[end - 1])) end--;
          }
          const raw = segment.slice(start, end);
          const text = raw.trim();
          if (text) result.push({ page, block, offset: index + start + raw.indexOf(text), text });
          start = end;
        }
      }
    }
    cachedPage = page;
    cached = result;
    return result;
  }

  function at({ page, block, offset }: ListeningPosition): Passage | undefined {
    for (let p = page; p <= layout.pages.length; p++) {
      const part = passages(p).find(
        (item) =>
          p !== page ||
          item.block > block ||
          (item.block === block && item.offset + item.text.length > offset),
      );
      if (part) return part;
    }
  }

  function step(from: Passage, dir: 1 | -1): Passage | undefined {
    const parts = passages(from.page);
    const current = parts.findIndex((p) => p.block === from.block && p.offset === from.offset);
    if (parts[current + dir]) return parts[current + dir];
    for (let page = from.page + dir; page >= 1 && page <= layout.pages.length; page += dir) {
      const part = passages(page).at(dir === 1 ? 0 : -1);
      if (part) return part;
    }
  }
  return { at, step };
}

// Begin at the visible column when a small screen splits a logical page.
export function visibleStart(stage: HTMLElement, page: number, part: number): ListeningPosition {
  const first = { page, block: 0, offset: 0 };
  if (part === 0) return first;
  const article = stage.querySelector('article[data-page="' + page + '"]');
  if (!article) return first;
  const left = article.parentElement!.parentElement!.getBoundingClientRect().left - 1;
  for (const [block, element] of Array.from(article.children).entries()) {
    if (!Array.from(element.getClientRects()).some((rect) => rect.left >= left)) continue;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let offset = 0;
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const size = node.textContent?.length ?? 0;
      let lo = 0,
        hi = size;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        range.setStart(node, mid);
        range.setEnd(node, mid + 1);
        const rect = range.getClientRects()[0];
        if (rect && rect.left >= left) hi = mid;
        else lo = mid + 1;
      }
      if (lo < size) return { page, block, offset: offset + lo };
      offset += size;
    }
    if (!offset) return { page, block, offset: 0 };
  }
  return first;
}
