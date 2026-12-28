import { pageText, style, type Block, type Run } from './model.ts';

// Build a literal, whitespace-insensitive search. Match before splitting a
// highlight into inline runs, so formatting never interrupts a phrase.
function patternFor(query: string) {
  const words = query
    .trim()
    .split(/\s+/gu)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(words.join('\\s+'), 'iu');
}

function find(pages: Block[][], index: number, pattern: RegExp) {
  const text = pageText(pages[index]);
  const next = pages[index + 1];
  const after = next && !next[0].continued ? '\n\n' : '';
  const combined = next ? text + after + pageText(next) : text;
  const match = pattern.exec(combined);
  if (!match || match.index >= text.length) return;
  const start = match.index,
    end = start + match[0].length;
  return { combined, start, end, spill: end - text.length - after.length };
}

export function searchPages(pages: Block[][], input: string, limit = 100) {
  const hits: { page: number; excerpt: string }[] = [];
  if (!input.trim()) return hits;
  const pattern = patternFor(input);
  for (let i = 0; i < pages.length; i++) {
    const result = find(pages, i, pattern);
    if (!result) continue;
    const { combined, start, end } = result;
    const before = Math.max(0, start - 65),
      after = end + 80;
    const excerpt = combined.slice(before, after).replace(/\s+/gu, ' ').trim();
    hits.push({
      page: i + 1,
      excerpt: (before ? '…' : '') + excerpt + (combined.length > after ? '…' : ''),
    });
    if (hits.length >= limit) break;
  }
  return hits;
}

export function withHighlight(pages: Block[][], index: number, query: string) {
  const page = pages[index];
  if (!query) return page;
  const pattern = patternFor(query);
  const match = find(pages, index, pattern);
  const spill = (index > 0 && find(pages, index - 1, pattern)?.spill) || 0;
  if (!match && spill <= 0) return page;
  const start = match?.start ?? 0,
    end = match?.end ?? spill;
  let cursor = 0;
  return page.map((block) => {
    const runs: Run[] = [];
    for (const run of block.runs) {
      const from = Math.max(0, start - cursor);
      const to = Math.min(run.text.length, end - cursor);
      if (from >= to) runs.push(run);
      else {
        if (from) runs.push({ ...run, text: run.text.slice(0, from) });
        runs.push({
          ...run,
          text: run.text.slice(from, to),
          style: (run.style || 0) | style.highlight,
        });
        if (to < run.text.length) runs.push({ ...run, text: run.text.slice(to) });
      }
      cursor += run.text.length;
    }
    cursor += 2; // mirror the paragraph separators in pageText()
    return { ...block, runs };
  });
}
