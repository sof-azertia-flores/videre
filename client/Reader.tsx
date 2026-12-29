import { searchPages } from '../shared/search.ts';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type TouchEvent,
} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Headphones,
  List,
  Maximize,
  Minimize,
  Minus,
  Plus,
  Search,
  WifiOff,
  X,
} from 'lucide-react';
import {
  contentPath,
  readPath,
  snippet,
  type Book,
  type Edition,
  type Layout,
} from '../shared/model.ts';
import { useApp } from './context.ts';
import { loadLayout, message, save, saved } from './data.ts';
import { Appearance, Editions } from './Dialogs.tsx';
import { follow, go } from './navigation.ts';
import { Spread, type Destination, type ReadingStyle, type View } from './Spread.tsx';
import { Dialog } from './ui.tsx';
import { Narrator } from './Narrator.tsx';
import { visibleStart, type ListeningPosition, type Passage } from './narration.ts';
import './narration.css';

interface ReaderProps {
  id: string;
  version: number;
  page: number;
  part: number;
}
type Panel = 'contents' | 'bookmarks' | 'search' | 'display' | 'versions' | 'jump';

function back() {
  if (['/', '/tags', '/bookmarks'].includes(history.state?.from?.split('?')[0])) history.back();
  else go('/');
}

export function Reader(props: ReaderProps) {
  const { library } = useApp();
  const { id, version, page } = props;
  const book = library.books.find((b) => b.id === id);
  const edition = book?.editions.find((e) => e.version === version);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [failure, setFailure] = useState('');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    if (edition?.title) document.title = edition.title + ' · Videre';
    if (!edition?.title) return;
    loadLayout(id, version)
      .then((data) => {
        if (current) setLayout(data);
      })
      .catch((err) => {
        if (current) setFailure(message(err));
      });
    return () => {
      current = false;
    };
  }, [id, version, edition?.title, attempt]);
  if (
    !book ||
    !edition ||
    !Number.isInteger(page) ||
    page < 1 ||
    page > edition.pageCount ||
    failure
  )
    return (
      <div className="initial">
        <h1>{failure ? 'Couldn’t open this edition' : 'Page not found'}</h1>
        {failure && (
          <>
            <p>{failure}</p>
            <button
              className="primary"
              onClick={() => {
                setFailure('');
                retry((n) => n + 1);
              }}
            >
              Try again
            </button>
          </>
        )}
        <a href="/" className="secondary" onClick={follow}>
          Back to library
        </a>
      </div>
    );
  if (!layout)
    return (
      <div className="initial">
        <div className="spinner" aria-label="Opening book" />
      </div>
    );
  return <ReadingRoom {...props} book={book} edition={edition} layout={layout} />;
}

const defaultSettings: ReadingStyle = { size: 100, leading: 1.52, font: 'serif', layout: 'auto' };

function ReadingRoom({
  id,
  version,
  page,
  part,
  book,
  edition,
  layout,
}: ReaderProps & { book: Book; edition: Edition; layout: Layout }) {
  const { library, offline, change, notify } = useApp();
  const [settings, setSettings] = useState<ReadingStyle>(() => saved('reading', defaultSettings));
  const [view, setView] = useState<View>({ visible: [] });
  const [panel, setPanel] = useState<Panel | null>(null);
  const [query, setQuery] = useState('');
  const [destination, setDestination] = useState<Destination | null>(null);
  const [listening, setListening] = useState<ListeningPosition | null>(null);
  const [highlight, setHighlight] = useState('');
  const [full, setFull] = useState(!!document.fullscreenElement);
  const [seeking, setSeeking] = useState<number | null>(null);
  const [returnTo, setReturnTo] = useState<{ page: number; part: number } | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const total = layout.pages.length;
  const marks = library.bookmarks.filter((m) => m.bookId === id && m.version === version);
  const marked = marks.some((m) => m.page === page);
  const hits = useMemo(() => searchPages(layout.pages, query), [layout, query]);
  const close = () => setPanel(null);

  const jump = useCallback(
    (num: number, offset = 0, target: Destination | null = null) => {
      close();
      setListening(null);
      setDestination(target);
      go(readPath(id, version, Math.min(total, Math.max(1, num)), offset), true);
    },
    [id, version, total],
  );

  function stopListening() {
    setListening(null);
    setDestination(null);
  }
  function toggleListening() {
    if (listening) return stopListening();
    setHighlight('');
    setListening(visibleStart(stage.current!, page, part));
  }
  function followSpeech({ page: num, block, offset, text }: Passage) {
    setDestination({ page: num, block, offset, spokenEnd: offset + text.length });
    if (location.pathname !== readPath(id, version, num)) go(readPath(id, version, num), true);
  }

  function followLink(num: number, block?: number, offset?: number) {
    setReturnTo({ page, part });
    jump(num, 0, { page: num, block, offset });
  }

  function toggle(num: number) {
    const exists = marks.some((m) => m.page === num);
    change({
      kind: 'bookmark',
      id,
      version,
      page: num,
      value: exists
        ? null
        : {
            bookId: id,
            version,
            page: num,
            excerpt: snippet(layout.pages[num - 1]),
            added: Date.now(),
          },
    });
    notify(exists ? 'Bookmark removed' : 'Page ' + num + ' bookmarked');
  }
  function finish() {
    leaving.current = true;
    change({
      kind: 'progress',
      id,
      version,
      value: { page: total, part: 0, finished: true, updated: Date.now() },
    });
    notify('Finished ' + edition.title);
    back();
  }
  function turn(direction: 1 | -1) {
    const target = direction > 0 ? view.next : view.previous;
    if (target) jump(target.page, target.part);
  }

  const first = view.visible[0],
    last = view.visible.at(-1);
  // After a turn within the same logical page, the previous layout's part is
  // still visible for one render. Never navigate from that stale measurement.
  const actualPart = first?.page === page && view.requestedPart === part ? first.part : undefined;
  const actualParts = first?.page === page ? first.parts : undefined;
  const leaving = useRef(false);
  useEffect(() => {
    if (actualPart === undefined || leaving.current) return;
    if (actualPart !== part) {
      if (listening) go(readPath(id, version, page, actualPart), true);
      else jump(page, actualPart);
      return;
    }
    change({
      kind: 'progress',
      id,
      version,
      value: { page, part, finished: false, updated: Date.now() },
    });
  }, [page, part, version, id, actualPart, jump, change, listening]);

  useEffect(() => {
    const onFull = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFull);
    return () => document.removeEventListener('fullscreenchange', onFull);
  }, []);
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (
        panel ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        document.querySelector('dialog[open]')
      )
        return;
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)
        return;
      const code = event.key;
      if (
        code === 'ArrowRight' ||
        code === 'PageDown' ||
        (code === ' ' && !(event.target instanceof HTMLButtonElement))
      )
        turn(1);
      else if (code === 'ArrowLeft' || code === 'PageUp') turn(-1);
      else if (code === 'Home') jump(1);
      else if (code === 'End') jump(total);
      else if (code.toLowerCase() === 'b') toggle(page);
      else if (code === '/') setPanel('search');
      else if (code === 'Escape' && listening) stopListening();
      else if (code === 'Escape' && !full) back();
      else return;
      event.preventDefault();
    }
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  });
  useEffect(() => {
    const element = stage.current!;
    // Claim horizontal swipes before the browser begins a scroll fling. A
    // native fling can consume the next tap on the toolbar, even on a page
    // with no scrolling. Leave selections, vertical motion and pinch zoom alone.
    function move(event: globalThis.TouchEvent) {
      if (
        !start.current ||
        event.touches.length !== 1 ||
        !event.cancelable ||
        !window.getSelection()?.isCollapsed
      )
        return;
      const dx = Math.abs(event.touches[0].clientX - start.current.x);
      const dy = Math.abs(event.touches[0].clientY - start.current.y);
      if (dx > Math.max(8, dy * 1.4)) event.preventDefault();
    }
    element.addEventListener('touchmove', move, { passive: false });
    return () => element.removeEventListener('touchmove', move);
  }, []);
  function touchEnd(event: TouchEvent) {
    if (!start.current || !window.getSelection()?.isCollapsed) return;
    const dx = event.changedTouches[0].clientX - start.current.x;
    const dy = event.changedTouches[0].clientY - start.current.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) turn(dx < 0 ? 1 : -1);
    start.current = null;
  }
  async function fullscreen() {
    try {
      if (full) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      notify('Full screen is unavailable on this device.');
    }
  }
  const end = !!last && !view.next;
  const range = last && last.page !== page && first.page === page ? page + '–' + last.page : page;
  const partLabel =
    actualParts && actualParts > 1 ? ' · ' + ((actualPart || 0) + 1) + '/' + actualParts : '';
  const percent = end ? 100 : Math.min(99, Math.round(((page - 1) / total) * 100));
  const locationText = 'Page ' + (seeking ?? range) + ' of ' + total.toLocaleString();
  const prevButton = (
    <button
      aria-label="Previous page"
      className="icon page-turn prev"
      disabled={!view.previous}
      onClick={() => turn(-1)}
    >
      <ChevronLeft />
    </button>
  );
  const nextButton = end ? (
    <button
      aria-label="Finish book"
      title="Finish book"
      className="icon page-turn next finish"
      onClick={finish}
    >
      <Check />
    </button>
  ) : (
    <button
      aria-label="Next page"
      className="icon page-turn next"
      disabled={!view.next}
      onClick={() => turn(1)}
    >
      <ChevronRight />
    </button>
  );

  return (
    <main className="reader">
      <h1 className="visually-hidden">{edition.title}</h1>
      <header className="reader-bar">
        <div className="reader-tools">
          <button className="back" onClick={back} aria-label="Back to library">
            <ArrowLeft size={19} />
            <span>Library</span>
          </button>
          <i className="bar-rule" />
          <button
            className="icon"
            aria-label="Contents"
            title="Contents"
            onClick={() => setPanel('contents')}
          >
            <List size={21} />
          </button>
          <button
            className="icon"
            aria-label="Search in book"
            title="Search in book (/)"
            onClick={() => setPanel('search')}
          >
            <Search size={19} />
          </button>
        </div>
        <div className="running-title" aria-hidden="true">
          {edition.title}
          {book.editions.length > 1 && <span>v{version}</span>}
        </div>
        <div className="reader-tools right">
          {offline && <WifiOff size={15} />}
          <button
            className="icon listen"
            aria-label="Read aloud"
            title="Read aloud"
            aria-expanded={!!listening}
            onClick={toggleListening}
          >
            <Headphones size={19} />
            <span>Listen</span>
          </button>
          <button
            className="icon type-settings"
            onClick={() => setPanel('display')}
            aria-label="Reading settings"
            title="Reading settings"
          >
            Aa
          </button>
          <button
            className="icon"
            aria-pressed={marked}
            onClick={() => toggle(page)}
            aria-label={marked ? 'Remove bookmark' : 'Add bookmark'}
            title="Bookmark (B)"
          >
            <Bookmark size={19} fill={marked ? 'currentColor' : 'none'} />
          </button>
          {document.fullscreenEnabled && (
            <button
              className="icon fullscreen"
              onClick={fullscreen}
              title="Full screen"
              aria-label={full ? 'Exit full screen' : 'Full screen'}
            >
              {full ? <Minimize size={19} /> : <Maximize size={19} />}
            </button>
          )}
          <button
            className="icon"
            onClick={() => setPanel('versions')}
            title="Book editions"
            aria-label="Book editions"
          >
            <Ellipsis size={21} />
          </button>
        </div>
      </header>

      <div
        className="stage"
        ref={stage}
        onTouchCancel={() => {
          start.current = null;
        }}
        onTouchStart={(e) => {
          start.current =
            e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
        }}
        onTouchEnd={touchEnd}
      >
        {prevButton}
        <Spread
          destination={destination}
          layout={layout}
          page={page}
          part={part}
          goTo={followLink}
          settings={settings}
          query={highlight}
          assetUrl={contentPath(id, version) + '/assets'}
          title={edition.title}
          author={edition.author}
          marked={marks.map((m) => m.page)}
          toggle={toggle}
          view={view}
          onView={setView}
        />
        {nextButton}
      </div>

      {listening && (
        <Narrator
          key={id + '/' + version}
          layout={layout}
          start={listening}
          storageKey={'listening:' + id + ':' + version}
          follow={followSpeech}
          close={stopListening}
        />
      )}
      <footer className="reader-footer">
        {prevButton}
        <div className="scrubber">
          <button
            className="location"
            aria-label={locationText + partLabel + ' — Go to page'}
            title="Go to page"
            onClick={() => setPanel('jump')}
          >
            <span aria-live="polite">{locationText}</span>
            <span className="part-label">{partLabel}</span>
          </button>
          <input
            type="range"
            min={1}
            max={total}
            value={seeking ?? page}
            aria-label="Reading position"
            aria-valuetext={locationText}
            style={
              {
                '--read': (((seeking ?? page) - 1) / Math.max(1, total - 1)) * 100 + '%',
              } as React.CSSProperties
            }
            onChange={(e) => setSeeking(Number(e.target.value))}
            onPointerUp={(e) => {
              jump(Number(e.currentTarget.value));
              setSeeking(null);
            }}
            onKeyUp={(e) => {
              if (seeking !== null) {
                jump(Number(e.currentTarget.value));
                setSeeking(null);
              }
            }}
            onPointerCancel={() => setSeeking(null)}
            onBlur={() => setSeeking(null)}
          />
          <span className="percent">{percent}%</span>
        </div>
        {nextButton}
      </footer>
      {!listening && (returnTo || highlight) && (
        <div className="reader-return">
          {returnTo && (
            <button
              onClick={() => {
                jump(returnTo.page, returnTo.part);
                setReturnTo(null);
              }}
            >
              <ArrowLeft size={15} />
              Page {returnTo.page}
            </button>
          )}
          {highlight && (
            <button onClick={() => setPanel('search')}>
              <Search size={15} />
              Results
            </button>
          )}
          <button
            className="icon"
            aria-label="Dismiss"
            onClick={() => {
              setReturnTo(null);
              setDestination(null);
              setHighlight('');
            }}
          >
            <X size={15} />
          </button>
        </div>
      )}

      {(panel === 'contents' || panel === 'bookmarks') && (
        <Dialog title={edition.title} onClose={close} className="contents">
          <div className="dialog-body">
            <div className="segments">
              <button aria-pressed={panel === 'contents'} onClick={() => setPanel('contents')}>
                Contents
              </button>
              <button aria-pressed={panel === 'bookmarks'} onClick={() => setPanel('bookmarks')}>
                Bookmarks ({marks.length})
              </button>
            </div>
            <div className="chapter-list">
              {panel === 'contents' ? (
                <>
                  {layout.chapters[0]?.page !== 1 && (
                    <button onClick={() => jump(1)}>
                      Beginning<span>1</span>
                    </button>
                  )}
                  {layout.chapters.map((chapter, i) => (
                    <button
                      key={i}
                      onClick={() => jump(chapter.page)}
                      aria-current={
                        chapter.page <= page &&
                        (!layout.chapters[i + 1] || layout.chapters[i + 1].page > page)
                          ? 'location'
                          : undefined
                      }
                      style={{ paddingLeft: Math.max(0, chapter.level - 2) * 12 }}
                    >
                      {chapter.title}
                      <span>{chapter.page}</span>
                    </button>
                  ))}
                  {!layout.chapters.length && (
                    <p className="subtle">There are no headings in this edition.</p>
                  )}
                </>
              ) : marks.length ? (
                marks.map((b) => (
                  <button key={b.page} onClick={() => jump(b.page)}>
                    {b.excerpt || 'Bookmarked page'}
                    <span>{b.page}</span>
                  </button>
                ))
              ) : (
                <p className="subtle">No bookmarks in this edition.</p>
              )}
            </div>
          </div>
        </Dialog>
      )}
      {panel === 'search' && (
        <Dialog title="Search in book" onClose={close} className="contents">
          <div className="dialog-body reader-search">
            <input
              type="search"
              autoFocus
              aria-label="Find text"
              value={query}
              maxLength={300}
              placeholder="Find text in this edition…"
              onChange={(e) => setQuery(e.target.value)}
            />
            {query.trim() && (
              <small>
                {hits.length === 100
                  ? 'First 100 matching pages'
                  : hits.length === 1
                    ? '1 matching page'
                    : hits.length + ' matching pages'}
              </small>
            )}
            <div className="chapter-list">
              {hits.map((hit) => (
                <button
                  key={hit.page}
                  onClick={() => {
                    setHighlight(query.trim());
                    jump(hit.page, 0, { page: hit.page, search: true });
                  }}
                >
                  {hit.excerpt}
                  <span>{hit.page}</span>
                </button>
              ))}
            </div>
          </div>
        </Dialog>
      )}
      {panel === 'display' && (
        <Display
          settings={settings}
          update={(value) => {
            setSettings(value);
            save('reading', value);
          }}
          close={close}
        />
      )}
      {panel === 'versions' && (
        <Dialog title="Book editions" onClose={close}>
          <div className="dialog-body">
            <div>
              <h3>{edition.title}</h3>
              <small>
                {edition.author} · Edition {version}
              </small>
            </div>
            <Editions book={book} close={close} />
            <button className="secondary" onClick={finish}>
              <Check size={16} />
              Mark as finished
            </button>
          </div>
        </Dialog>
      )}
      {panel === 'jump' && (
        <Dialog title="Go to page" onClose={close} className="confirm">
          <form
            onSubmit={(event: FormEvent<HTMLFormElement>) => {
              event.preventDefault();
              jump(Number(new FormData(event.currentTarget).get('number')));
            }}
          >
            <div className="dialog-body turn-input">
              <input
                aria-label="Page number"
                autoFocus
                onFocus={(e) => e.target.select()}
                type="number"
                inputMode="numeric"
                required
                name="number"
                min={1}
                max={total}
                defaultValue={page}
              />
              <small>of {total.toLocaleString()} pages</small>
            </div>
            <div className="dialog-foot">
              <button type="button" className="secondary" onClick={close}>
                Cancel
              </button>
              <button className="primary">
                Go to page
                <ArrowRight size={16} />
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </main>
  );
}

function Display({
  settings,
  update,
  close,
}: {
  settings: ReadingStyle;
  update: (s: ReadingStyle) => void;
  close: () => void;
}) {
  return (
    <Dialog title="Reading settings" onClose={close}>
      <div className="dialog-body reading-settings">
        <Appearance />
        <div className="row">
          <strong>Text size</strong>
          <div className="stepper">
            <button
              className="icon"
              aria-label="Decrease text size"
              disabled={settings.size <= 80}
              onClick={() => update({ ...settings, size: settings.size - 10 })}
            >
              <Minus size={17} />
            </button>
            <span>{settings.size}%</span>
            <button
              className="icon"
              aria-label="Increase text size"
              disabled={settings.size >= 180}
              onClick={() => update({ ...settings, size: settings.size + 10 })}
            >
              <Plus size={17} />
            </button>
          </div>
        </div>
        <div className="segments">
          <button
            aria-pressed={settings.font === 'serif'}
            onClick={() => update({ ...settings, font: 'serif' })}
            style={{ fontFamily: 'var(--reading)' }}
          >
            Serif
          </button>
          <button
            aria-pressed={settings.font === 'sans'}
            onClick={() => update({ ...settings, font: 'sans' })}
          >
            Sans serif
          </button>
        </div>
        <div>
          <strong>Line spacing</strong>
          <div className="segments">
            {[1.35, 1.52, 1.8].map((leading, index) => (
              <button
                key={leading}
                aria-pressed={settings.leading === leading}
                onClick={() => update({ ...settings, leading })}
              >
                {['Compact', 'Regular', 'Relaxed'][index]}
              </button>
            ))}
          </div>
        </div>
        <div>
          <strong>Page layout</strong>
          <div className="segments">
            <button
              aria-pressed={settings.layout === 'auto'}
              onClick={() => update({ ...settings, layout: 'auto' })}
            >
              Automatic
            </button>
            <button
              aria-pressed={settings.layout === 'single'}
              onClick={() => update({ ...settings, layout: 'single' })}
            >
              Single page
            </button>
          </div>
        </div>
        <small>
          Page numbers stay fixed. Larger text or smaller screens may split a page into parts.
        </small>
        <div className="row">
          <button className="text-action" onClick={() => update(defaultSettings)}>
            Reset typography
          </button>
          <button className="primary" onClick={close}>
            Done
          </button>
        </div>
      </div>
    </Dialog>
  );
}
