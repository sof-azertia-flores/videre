import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowRight,
  BookOpen,
  Bookmark,
  Check,
  ChevronRight,
  Ellipsis,
  LayoutGrid,
  Library as LibraryIcon,
  List,
  Pencil,
  Plus,
  Rss,
  Search,
  Settings,
  Tag,
  Tags,
  WifiOff,
  X,
} from 'lucide-react';
import { percentage, readPath, sameTag, snippet, uniqueTags, type Book } from '../shared/model.ts';
import { useApp } from './context.ts';
import { loadLayout, save, saved } from './data.ts';
import { follow, go, resume } from './navigation.ts';
import { Brand, Cover, Select } from './ui.tsx';

const navigation = [
  { href: '/', text: 'Library', icon: LibraryIcon },
  { href: '/bookmarks', text: 'Bookmarks', icon: Bookmark },
  { href: '/tags', text: 'Tags', icon: Tag },
];
function tagUrl(tag: string, query = '') {
  const params = new URLSearchParams();
  if (tag) params.set('tag', tag);
  if (query) params.set('q', query);
  return params.size ? '/?' + params.toString() : '/';
}
function tagColor(tag: string) {
  const known: Record<string, number> = {
    romance: 0,
    nature: 1,
    fiction: 2,
    modernism: 1,
    poetry: 3,
    adventure: 4,
    gothic: 5,
    essays: 3,
  };
  const key = tag.toLowerCase();
  return Object.hasOwn(known, key)
    ? known[key]
    : Array.from(tag).reduce((n, ch) => n + ch.charCodeAt(0), 0) % 6;
}

function Header({
  url,
  query,
  setQuery,
}: {
  url: URL;
  query: string;
  setQuery: (text: string) => void;
}) {
  const { open, offline } = useApp();
  const ref = useRef<HTMLInputElement>(null);
  const [expanded, setExpanded] = useState(false);
  function showSearch() {
    setExpanded(true);
    requestAnimationFrame(() => ref.current?.focus());
  }
  function hideSearch() {
    setExpanded(false);
    setQuery('');
    ref.current?.blur();
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.key === '/' &&
        !document.querySelector('dialog[open]') &&
        e.target !== ref.current &&
        !e.ctrlKey &&
        !e.metaKey
      ) {
        e.preventDefault();
        showSearch();
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  const current = navigation.find((item) => item.href === url.pathname);
  return (
    <header className={'topbar' + (expanded ? ' expanded' : '')}>
      <div className="wrap topbar-inner">
        <Brand />
        <nav aria-label="Main">
          {navigation.map(({ href, text, icon: Icon }) => (
            <a
              key={href}
              href={href}
              onClick={(e) => {
                setExpanded(false);
                follow(e);
              }}
              aria-current={url.pathname === href ? 'page' : undefined}
            >
              <Icon size={18} />
              {text}
            </a>
          ))}
        </nav>
        <div className="header-actions">
          <div className="library-search">
            <Search size={18} />
            <input
              aria-label={'Search ' + current?.text.toLowerCase()}
              ref={ref}
              type="text"
              inputMode="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={'Search ' + current?.text.toLowerCase() + '…'}
              onKeyDown={(e) => {
                if (e.key === 'Escape') hideSearch();
              }}
            />
            {query || expanded ? (
              <button className="icon" aria-label="Clear search" onClick={hideSearch}>
                <X size={16} />
              </button>
            ) : (
              <kbd>/</kbd>
            )}
          </div>
          <button className="icon mobile-search" onClick={showSearch} aria-label="Search">
            <Search size={20} />
          </button>
          {offline ? (
            <button
              className="icon feed-trigger"
              aria-label="Offline settings"
              title="Offline"
              onClick={() => open({ type: 'settings' })}
            >
              <WifiOff size={19} />
            </button>
          ) : (
            <button
              className="icon feed-trigger"
              aria-label="RSS feed"
              title="RSS feed"
              onClick={() => open({ type: 'feed' })}
            >
              <Rss size={19} />
            </button>
          )}
          <button
            className="icon settings-trigger"
            aria-label="Settings"
            title="Settings"
            onClick={() => open({ type: 'settings' })}
          >
            <Settings size={20} />
          </button>
          <button
            className="primary add"
            onClick={() => open({ type: 'publish' })}
            aria-label="Add book"
          >
            <Plus size={18} />
            <span>Add book</span>
          </button>
        </div>
      </div>
    </header>
  );
}

function Hero({ books }: { books: Book[] }) {
  const { library, change, notify } = useApp();
  const [saving, setSaving] = useState(false);
  const last = books
    .flatMap((b) => b.editions.map((e) => ({ b, e })))
    .filter(({ e }) => e.progress && !e.progress.finished)
    .sort((a, b) => b.e.progress!.updated - a.e.progress!.updated)[0];
  const book =
    last?.b ||
    books.find((b) => b.id === 'moby-dick' && !b.editions[0].progress) ||
    books.find((b) => !b.editions[0].progress);
  if (!book) return null;
  const edition = last?.e || book.editions[0];
  const { title, author, progress, pageCount } = edition;
  const marine = book.id === 'moby-dick' && edition.version === 1;
  const page = progress?.page ?? 1;
  const marked = library.bookmarks.some(
    (b) => b.bookId === book.id && b.version === edition.version && b.page === page,
  );
  const markLabel = marked ? 'Remove bookmark' : 'Bookmark page ' + page;
  const bookmark = async () => {
    let excerpt = edition.excerpt;
    if (!marked) {
      setSaving(true);
      try {
        const layout = await loadLayout(book.id, edition.version);
        excerpt = snippet(layout.pages[page - 1]);
      } catch {
        // A device can know about a reading position without having a local
        // copy. The server also generates the excerpt when the queue syncs.
        if (page !== 1) excerpt = 'Saved while offline';
      } finally {
        setSaving(false);
      }
    }
    change({
      kind: 'bookmark',
      id: book.id,
      version: edition.version,
      page,
      value: marked
        ? null
        : { bookId: book.id, version: edition.version, page, excerpt, added: Date.now() },
    });
    notify(marked ? 'Bookmark removed' : 'Page ' + page + ' bookmarked');
  };
  const excerpt = marine
    ? 'Call me Ishmael. Some years ago—never mind how long precisely—having little or no money in my purse…'
    : edition.excerpt.length > 125
      ? edition.excerpt.slice(0, 125).replace(/\s+\S*$/, '') + '…'
      : edition.excerpt;
  return (
    <section
      className={'hero ' + (marine ? 'marine' : 'personal')}
      aria-label={progress ? 'Continue reading' : 'Featured book'}
    >
      {!marine && (
        <div className="hero-art">
          <Cover edition={edition} />
        </div>
      )}
      <div className="hero-copy">
        <div className="eyebrow">
          <BookOpen size={17} strokeWidth={1.9} />
          {progress ? 'Continue reading' : 'Featured book'}
        </div>
        <h1 title={title}>{title}</h1>
        <div className="byline">
          <span title={author}>{author}</span>
          {book.editions.length > 1 && <span className="edition-label">v{edition.version}</span>}
        </div>
        {progress ? (
          <div className="hero-progress">
            <div>
              <span>
                Page {page.toLocaleString()} of {pageCount.toLocaleString()}
              </span>
              <span>{percentage(edition)}%</span>
            </div>
            <progress max={100} value={percentage(edition)} aria-label="Reading progress" />
          </div>
        ) : (
          <p className="hero-excerpt">“{excerpt}”</p>
        )}
        <div className="hero-actions">
          <a className="primary" href={resume(book, edition)} onClick={follow}>
            {progress ? 'Resume reading' : 'Start reading'}
            <ArrowRight size={17} />
          </a>
          <button
            className={'mark' + (marked ? ' marked' : '')}
            title={markLabel}
            aria-label={markLabel}
            aria-pressed={marked}
            disabled={saving}
            onClick={bookmark}
          >
            <Bookmark size={19} fill={marked ? 'currentColor' : 'none'} />
          </button>
        </div>
      </div>
    </section>
  );
}

function BookCard({ book }: { book: Book }) {
  const { open } = useApp();
  const edition = book.editions[0];
  const { title, author, progress } = edition;
  const link = resume(book);
  const value = percentage(edition);
  return (
    <article className="book">
      <a className="cover-link" href={link} onClick={follow}>
        <span className="visually-hidden">
          Read {title} by {author}
        </span>
        <Cover edition={edition} />
        {progress && (
          <div className="cover-progress">
            <span style={{ width: value + '%' }} />
          </div>
        )}
      </a>
      <div className="book-info">
        <div className="title-row">
          <h3>
            <a href={link} onClick={follow} title={title}>
              {title}
            </a>
          </h3>
          <button
            className="icon more"
            onClick={() => open({ type: 'details', book })}
            aria-label={'Manage ' + title}
            title="Book details"
          >
            <Ellipsis size={19} />
          </button>
        </div>
        <div className="author">{author}</div>
        <div className="book-tags">
          {book.tags.slice(0, 2).map((tag) => (
            <a
              key={tag}
              href={tagUrl(tag)}
              onClick={follow}
              className={'tag color-' + tagColor(tag)}
              title={tag}
            >
              {tag}
            </a>
          ))}
          {book.tags.length > 2 && (
            <button className="tag" onClick={() => open({ type: 'details', book })}>
              +{book.tags.length - 2}
            </button>
          )}
        </div>
      </div>
      <div className="list-meta">
        {edition.pageCount.toLocaleString()} {edition.pageCount === 1 ? 'page' : 'pages'}
      </div>
      <div className="list-status">
        {progress?.finished ? (
          <>
            <Check size={16} />
            Finished
          </>
        ) : progress ? (
          value + '% read'
        ) : (
          'Unread'
        )}
      </div>
      <button
        className="icon list-more"
        onClick={() => open({ type: 'details', book })}
        aria-label={'Manage ' + title}
      >
        <Ellipsis size={20} />
      </button>
    </article>
  );
}

function Empty({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <section className="empty">
      {icon}
      <h2>{title}</h2>
      {children}
    </section>
  );
}

const sortOptions = [
  { value: 'new', label: 'Recently added' },
  { value: 'opened', label: 'Last opened' },
  { value: 'title', label: 'Title A–Z' },
  { value: 'author', label: 'Author A–Z' },
];
function latest(book: Book) {
  return Math.max(...book.editions.map((e) => e.progress?.updated || 0));
}

function Library({
  query,
  tag,
  tags,
  reset,
}: {
  query: string;
  tag: string;
  tags: string[];
  reset: () => void;
}) {
  const {
    library: { books },
    open,
  } = useApp();
  const [sort, setSort] = useState(() => saved('sort', 'new'));
  const [view, setView] = useState(() => saved('view', 'grid'));
  const filter = !!(query || tag);
  const filtered = books
    .filter((book) => {
      const meta = book.editions[0];
      return (
        (!tag || book.tags.some((t) => sameTag(t, tag))) &&
        [meta.title, meta.author, ...book.tags].some((field) => field.toLowerCase().includes(query))
      );
    })
    .sort((a, b) => {
      if (sort === 'opened') return latest(b) - latest(a);
      if (sort === 'title' || sort === 'author')
        return a.editions[0][sort].localeCompare(b.editions[0][sort]);
      return b.editions[0].added - a.editions[0].added;
    });
  if (!books.length)
    return (
      <Empty icon={<LibraryIcon />} title="Your library is empty">
        <p>Bring in an EPUB, a web page, Markdown, or plain text.</p>
        <button className="primary" onClick={() => open({ type: 'publish' })}>
          <Plus />
          Add your first book
        </button>
      </Empty>
    );
  return (
    <>
      {!filter && <Hero books={books} />}
      <div className="section-head">
        <h2>
          {query ? 'Search results' : 'My library'}
          <span className="count">{filtered.length}</span>
        </h2>
        <div className="controls">
          <Select
            name="Filter by tag"
            icon={<Tag size={16} />}
            value={tags.find((t) => sameTag(t, tag)) || ''}
            onChange={(value) => go(tagUrl(value, query))}
            options={[
              { value: '', label: 'All tags' },
              ...tags.map((t) => ({ label: t, value: t })),
            ]}
          />
          <Select
            name="Sort by"
            icon={<ArrowDownWideNarrow size={17} />}
            value={sort}
            options={sortOptions}
            onChange={(value) => {
              setSort(value);
              save('sort', value);
            }}
          />
          <div className="view-switch" role="group" aria-label="Library view">
            {['grid', 'list'].map((v) => (
              <button
                className="icon"
                key={v}
                aria-label={v === 'grid' ? 'Grid view' : 'List view'}
                aria-pressed={v === view}
                onClick={() => {
                  setView(v);
                  save('view', v);
                }}
              >
                {v === 'grid' ? <LayoutGrid size={18} /> : <List size={20} />}
              </button>
            ))}
          </div>
        </div>
      </div>
      {filter && (
        <div className="filters">
          {tag && (
            <button className="filter" onClick={() => go(tagUrl('', query))}>
              {tag}
              <X size={14} />
            </button>
          )}
          {query && (
            <button className="text-action" onClick={reset}>
              Clear search
            </button>
          )}
        </div>
      )}
      {filtered.length ? (
        <div className={'collection ' + view}>
          {filtered.map((book) => (
            <BookCard book={book} key={book.id} />
          ))}
        </div>
      ) : (
        <Empty icon={<Search />} title="No matching books">
          <button
            className="text-action"
            onClick={() => {
              reset();
              go('/');
            }}
          >
            Show all books
          </button>
        </Empty>
      )}
    </>
  );
}

function Bookmarks({ query }: { query: string }) {
  const { library, change, notify } = useApp();
  const marks = library.bookmarks.flatMap((b) => {
    const book = library.books.find((item) => item.id === b.bookId);
    const edition = book?.editions.find((e) => e.version === b.version);
    if (
      !edition ||
      !book ||
      ![edition.author, edition.title, b.excerpt].some((text) => text.toLowerCase().includes(query))
    )
      return [];
    return [{ mark: b, edition, book }];
  });
  return (
    <>
      <div className="section-head">
        <h1>
          Bookmarks<span className="count">{marks.length}</span>
        </h1>
      </div>
      {marks.length ? (
        <div className="bookmark-list">
          {marks.map(({ mark, edition, book }) => (
            <article className="saved-page" key={book.id + '-' + mark.version + '-' + mark.page}>
              <a href={readPath(book.id, mark.version, mark.page)} onClick={follow}>
                <Cover edition={edition} small />
                <div>
                  <h2>{edition.title}</h2>
                  <div className="author">{edition.author}</div>
                  <p>{mark.excerpt}</p>
                  <span className="page-label">
                    Page {mark.page}
                    {book.editions.length > 1 ? ' · v' + mark.version : ''}
                  </span>
                </div>
              </a>
              <button
                className="icon"
                title="Remove bookmark"
                aria-label={'Remove bookmark for ' + edition.title + ' page ' + mark.page}
                onClick={() => {
                  change({
                    id: book.id,
                    version: mark.version,
                    kind: 'bookmark',
                    page: mark.page,
                    value: null,
                  });
                  notify('Bookmark removed');
                }}
              >
                <Bookmark fill="currentColor" size={19} />
              </button>
            </article>
          ))}
        </div>
      ) : (
        <Empty icon={<Bookmark />} title={query ? 'No matching bookmarks' : 'No bookmarks yet'}>
          {!query && <p>Select the bookmark in the reader to keep a page here.</p>}
        </Empty>
      )}
    </>
  );
}

function TagList({ tags, query }: { tags: string[]; query: string }) {
  const { library, open } = useApp();
  const visible = tags.filter((t) => t.toLowerCase().includes(query));
  return (
    <>
      <div className="section-head">
        <h1>
          Tags<span className="count">{visible.length}</span>
        </h1>
      </div>
      {visible.length ? (
        <div className="tag-list">
          {visible.map((tag) => {
            const books = library.books.filter((b) => b.tags.some((t) => sameTag(t, tag)));
            return (
              <article className="tag-item" key={tag}>
                <a href={tagUrl(tag)} onClick={follow}>
                  <span className={'tag-symbol color-' + tagColor(tag)}>
                    <Tag size={20} />
                  </span>
                  <div>
                    <h2>{tag}</h2>
                    <span>
                      {books.length} {books.length === 1 ? 'book' : 'books'}
                    </span>
                  </div>
                  <ChevronRight size={17} />
                </a>
                <button
                  className="icon"
                  title="RSS feed"
                  aria-label={'RSS feed for ' + tag}
                  onClick={() => open({ type: 'feed', tag })}
                >
                  <Rss size={17} />
                </button>
                <button
                  className="icon"
                  title="Edit tag"
                  aria-label={'Edit ' + tag}
                  onClick={() => open({ type: 'rename', tag })}
                >
                  <Pencil size={16} />
                </button>
              </article>
            );
          })}
        </div>
      ) : (
        <Empty icon={<Tags />} title={query ? 'No matching tags' : 'No tags yet'}>
          <p>Add tags in a book’s details to organize your library.</p>
        </Empty>
      )}
    </>
  );
}

export function LibraryView({ url }: { url: URL }) {
  const { library, offline } = useApp();
  const input = url.searchParams.get('q') || '';
  function setInput(value: string) {
    const next = new URL(url);
    if (value) next.searchParams.set('q', value);
    else next.searchParams.delete('q');
    go(next.href, true);
  }
  const query = input.trim().toLowerCase();
  const tags = uniqueTags(library.books.flatMap((b) => b.tags)).sort((a, b) => a.localeCompare(b));
  const tag = url.searchParams.get('tag') || '';
  useEffect(() => {
    document.title =
      (navigation.find((n) => n.href === url.pathname)?.text || 'Library') + ' · Videre';
  }, [url.pathname]);
  return (
    <>
      <Header key={url.pathname} url={url} query={input} setQuery={setInput} />
      <main className="wrap library-body">
        {offline && (
          <div className="notice">
            <WifiOff size={16} />
            Offline · Previously opened editions are available.
          </div>
        )}
        {url.pathname === '/bookmarks' ? (
          <Bookmarks query={query} />
        ) : url.pathname === '/tags' ? (
          <TagList tags={tags} query={query} />
        ) : (
          <Library query={query} tags={tags} tag={tag} reset={() => setInput('')} />
        )}
      </main>
    </>
  );
}
