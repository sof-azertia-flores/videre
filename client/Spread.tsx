import { useLayoutEffect, useRef } from 'react';
import { Bookmark } from 'lucide-react';
import { withHighlight } from '../shared/search.ts';
import { pageText, style, type Block, type Layout, type Run } from '../shared/model.ts';

export interface ReadingStyle {
  size: number;
  leading: number;
  font: 'serif' | 'sans';
  layout: 'auto' | 'single';
}

export interface Position {
  page: number;
  part: number;
  parts: number;
}
export interface View {
  requestedPart?: number;
  visible: Position[];
  previous?: Position;
  next?: Position;
}
export interface Destination {
  page: number;
  block?: number;
  offset?: number;
  search?: boolean;
  spokenEnd?: number;
}
interface Props {
  destination: Destination | null;
  layout: Layout;
  page: number;
  part: number;
  settings: ReadingStyle;
  assetUrl: string;
  goTo: (page: number, block?: number, offset?: number) => void;
  onView: (view: View) => void;
  query: string;
  title: string;
  author: string;
  marked: number[];
  toggle: (page: number) => void;
  view: View;
}

function Inline({ run, goTo }: { run: Run; goTo: Props['goTo'] }) {
  const flags = run.style || 0;
  let text: React.ReactNode = flags & style.highlight ? <mark>{run.text}</mark> : run.text;
  if (flags & style.bold) text = <strong>{text}</strong>;
  if (flags & style.italic) text = <em>{text}</em>;
  if (flags & style.code) text = <code>{text}</code>;
  if (flags & style.superscript) text = <sup>{text}</sup>;
  if (flags & style.subscript) text = <sub>{text}</sub>;
  if (flags & style.strike) text = <s>{text}</s>;
  if (run.target)
    return (
      <a
        href={'./' + run.target}
        onClick={(e) => {
          e.preventDefault();
          goTo(run.target!, run.targetBlock, run.targetOffset);
        }}
      >
        {text}
      </a>
    );
  if (run.href)
    return (
      <a href={run.href} target="_blank" rel="noopener noreferrer">
        {text}
      </a>
    );
  return text;
}

function TextBlock({
  block,
  goTo,
  assetUrl,
}: {
  block: Block;
  goTo: Props['goTo'];
  assetUrl: string;
}) {
  if (block.kind === 'image')
    return (
      <figure>
        <img src={assetUrl + '/' + block.image} alt={pageText([block])} />
      </figure>
    );
  if (block.kind === 'rule') return <hr />;
  const children = block.runs.map((run, i) => <Inline key={i} run={run} goTo={goTo} />);
  const flow = (block.continued ? ' continued' : '') + (block.continues ? ' continues' : '');
  if (block.kind === 'heading') {
    const parts =
      block.runs.length === 1 &&
      !(block.runs[0].style! & style.highlight) &&
      !block.runs[0].href &&
      !block.runs[0].target
        ? /^(Chapter|Book|Part|Letter)\s+([\dIVXLCDM]+)[:.]\s+(.+)$/i.exec(block.runs[0].text)
        : null;
    if ((block.level || 1) > 2) return <h3>{children}</h3>;
    return (
      <h2>
        {parts ? (
          <>
            <span>
              {parts[1]} {parts[2]}
            </span>
            {parts[3]}
          </>
        ) : (
          children
        )}
      </h2>
    );
  }
  if (block.kind === 'pre') return <pre>{children}</pre>;
  if (block.kind === 'quote') return <blockquote className={flow}>{children}</blockquote>;
  return (
    <p className={block.kind + flow} dir="auto">
      {children}
    </p>
  );
}

function spoken(block: Block, from: number, to: number): Block {
  if (block.kind === 'heading' || block.kind === 'image') return block;
  let cursor = 0;
  const runs: Run[] = [];
  for (const run of block.runs) {
    const start = Math.max(0, from - cursor);
    const end = Math.min(run.text.length, to - cursor);
    if (end <= start) runs.push(run);
    else {
      if (start) runs.push({ ...run, text: run.text.slice(0, start) });
      runs.push({
        ...run,
        text: run.text.slice(start, end),
        style: (run.style || 0) | style.highlight,
      });
      if (end < run.text.length) runs.push({ ...run, text: run.text.slice(end) });
    }
    cursor += run.text.length;
  }
  return { ...block, runs };
}

function locate(article: HTMLElement, destination: Destination, stride: number) {
  const element = destination.search
    ? article.querySelector('mark')
    : article.children[destination.block ?? 0];
  if (!element) return 0;
  let rect = element.getClientRects()[0];
  let offset = destination.offset || 0;
  if (offset) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const size = node.textContent?.length || 0;
      if (offset < size) {
        const range = document.createRange();
        range.setStart(node, offset);
        range.setEnd(node, offset + 1);
        rect = range.getClientRects()[0] || rect;
        break;
      }
      offset -= size;
    }
  }
  return rect ? Math.floor((rect.left - article.getBoundingClientRect().left) / stride) : 0;
}

// Each logical page has its own multicolumn context. In particular, Firefox
// need not honor break-before:column. Measure one column per page, then balance
// its overflow across as many equal-width parts as the device needs. Including
// the preceding pages in this small window makes previous and next inverses.
export function Spread({
  destination,
  layout,
  page,
  part,
  settings,
  assetUrl,
  goTo,
  query,
  title,
  author,
  marked,
  toggle,
  view,
  onView,
}: Props) {
  const track = useRef<HTMLDivElement>(null);
  const start = Math.max(1, page - 2);
  const pages = layout.pages
    .slice(start - 1, page + 2)
    .map((_, index) => withHighlight(layout.pages, start - 1 + index, query));

  useLayoutEffect(() => {
    const node = track.current!;
    let alive = true;
    const measure = () => {
      if (!alive || !node.offsetWidth) return;
      const articles = Array.from(node.querySelectorAll('article'));
      const slots = Number(getComputedStyle(node).getPropertyValue('--cols'));
      const gap = parseFloat(getComputedStyle(articles[0]).columnGap);
      const stride = (node.getBoundingClientRect().width + gap) / slots;
      for (const article of articles) article.style.removeProperty('--parts');
      const counts = articles.map((article) =>
        Math.max(1, Math.round((article.scrollWidth + gap) / stride)),
      );
      const positions: Position[] = [];
      for (const [index, article] of articles.entries()) {
        const count = counts[index];
        article.style.setProperty('--parts', String(count));
        article.style.left = positions.length * stride + 'px';
        for (let i = 0; i < count; i++)
          positions.push({ page: start + index, part: i, parts: count });
      }
      const first = positions.findIndex((pos) => pos.page === page);
      if (first < 0) return;
      const desired =
        destination?.page === page
          ? locate(articles[page - start], destination, stride)
          : Math.floor(part);
      const offset = first + Math.min(positions[first].parts - 1, Math.max(0, desired));
      const visible = positions.slice(offset, offset + slots);
      node.style.transform = `translateX(${-offset * stride}px)`;
      for (const [index, article] of articles.entries()) {
        article.toggleAttribute('inert', !visible.some((v) => v.page === start + index));
      }
      onView({
        requestedPart: part,
        visible,
        previous: offset ? positions[Math.max(0, offset - slots)] : undefined,
        next: positions[offset + slots],
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    document.fonts.ready.then(measure);
    document.fonts.addEventListener('loadingdone', measure);
    return () => {
      alive = false;
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', measure);
    };
  }, [layout, page, part, start, settings, onView, query, destination]);

  const slots = view.visible;
  return (
    <section
      className={'spread ' + (layout.pages.length === 1 ? 'single' : settings.layout)}
      aria-label="Book pages"
      lang={layout.language}
      style={
        {
          '--font-scale': settings.size / 100,
          '--leading': settings.leading,
          '--book-font': settings.font === 'serif' ? 'var(--reading)' : 'var(--ui)',
        } as React.CSSProperties
      }
    >
      <div className="spine" />
      <div className="paper-top">
        {slots.map(({ page: n, part: p }, i) => {
          const chapter = layout.chapters.findLast((c) => c.page <= n);
          const saved = marked.includes(n);
          return (
            <div key={i} className="running-head">
              <span>{i === 0 ? title : chapter?.title || author}</span>
              <button
                className={'ribbon' + (saved ? ' saved' : '')}
                aria-pressed={saved}
                aria-label={(saved ? 'Unbookmark page ' : 'Bookmark page ') + n}
                title={saved ? 'Remove bookmark' : 'Bookmark page ' + n}
                onClick={() => toggle(n)}
                tabIndex={p === 0 ? 0 : -1}
              >
                <Bookmark size={20} fill={saved ? 'currentColor' : 'none'} />
              </button>
            </div>
          );
        })}
      </div>
      <div className="paper-viewport">
        <div ref={track} className="page-track">
          {pages.map((blocks, i) => (
            <article data-page={start + i} key={start + i} aria-label={'Page ' + (start + i)}>
              {blocks.map((block, j) => (
                <TextBlock
                  block={
                    destination?.spokenEnd &&
                    destination.page === start + i &&
                    destination.block === j
                      ? spoken(block, destination.offset ?? 0, destination.spokenEnd)
                      : block
                  }
                  key={j}
                  goTo={goTo}
                  assetUrl={assetUrl}
                />
              ))}
            </article>
          ))}
        </div>
      </div>
      <div className="paper-foot" aria-hidden="true">
        {slots.map(({ page: n, part: p, parts }, i) => (
          <span key={i}>
            {n}
            {parts > 1 && (
              <small>
                {' '}
                · {p + 1}/{parts}
              </small>
            )}
          </span>
        ))}
      </div>
    </section>
  );
}
