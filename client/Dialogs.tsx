import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  CirclePlus,
  Download,
  File,
  FileText,
  ImagePlus,
  Laptop,
  LogOut,
  Moon,
  Plus,
  RotateCcw,
  Rss,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  contentPath,
  sameTag,
  uniqueTags,
  type Book,
  type Edition,
  type Format,
  type Publication,
} from '../shared/model.ts';
import { type Layer, type Theme, useApp } from './context.ts';
import { api, message } from './data.ts';
import { follow, go, resume } from './navigation.ts';
import { Cover, CopyButton, Dialog, Select } from './ui.tsx';

type Close = { onClose: () => void };

function TagInput({ value, setValue }: { value: string; setValue: (tags: string) => void }) {
  const { library } = useApp();
  const available = uniqueTags(library.books.flatMap((b) => b.tags)).filter(
    (tag) => !value.split(',').some((t) => sameTag(t.trim(), tag)),
  );
  return (
    <div className="tag-input">
      <label className="field">
        Tags
        <input
          placeholder="Fiction, Essay, Travel"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <small>Separate tags with commas.</small>
      {available.length > 0 && (
        <div className="suggestions">
          {available.slice(0, 5).map((t) => (
            <button
              key={t}
              type="button"
              className="tag"
              onClick={() => setValue(uniqueTags([...value.split(','), t]).join(', '))}
            >
              <Plus size={12} />
              {t}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function readData(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('This file could not be read.'));
    reader.readAsDataURL(file);
  });
}

const fileTypes: Record<string, Format> = {
  md: 'markdown',
  markdown: 'markdown',
  txt: 'text',
  html: 'html',
  htm: 'html',
  xhtml: 'html',
  epub: 'epub',
};
function Publish({ onClose, book }: Close & { book?: Book }) {
  const { refresh, notify, offline } = useApp();
  const current = book?.editions[0];
  const [paste, setPaste] = useState(false);
  const [format, setFormat] = useState<Format>('markdown');
  const [text, setText] = useState('');
  const [title, setTitle] = useState(current?.title || '');
  const [author, setAuthor] = useState(current?.author || '');
  const [tags, setTags] = useState(book?.tags.join(', ') || '');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [cover, setCover] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const action = book ? 'Publish edition' : 'Add book';
  function selectFile(next?: File) {
    if (!next) return;
    const ext = next.name.split('.').at(-1)!.toLowerCase();
    if (!Object.hasOwn(fileTypes, ext)) {
      setError('Use an EPUB, HTML, Markdown or text file.');
      return;
    }
    const limit = ext === 'epub' ? 20 : 8;
    if (next.size > limit * 1024 * 1024) {
      setError('Choose a file under ' + limit + ' MiB.');
      return;
    }
    setError('');
    setFile(next);
    if (!title && ext !== 'epub') setTitle(next.name.replace(/\.[^.]*$/, '').replaceAll('_', ' '));
  }
  async function selectCover(next?: File) {
    if (!next) return;
    if (next.size > 3 * 1024 * 1024) {
      setError('Choose a cover under 3 MiB.');
      return;
    }
    try {
      setCover(await readData(next));
      setError('');
    } catch (err) {
      setError(message(err));
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || offline) return;
    if ((!paste && !file) || (paste && !text.trim())) {
      setError(paste ? 'Paste your book content first.' : 'Select a book file first.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const type = paste ? format : fileTypes[file!.name.split('.').at(-1)!.toLowerCase()];
      const content = paste
        ? text
        : type === 'epub'
          ? (await readData(file!)).split(',')[1]
          : await file!.text();
      const input: Publication = {
        title,
        author,
        tags: uniqueTags(tags.split(',')),
        note,
        format: type,
        content,
        cover: cover || undefined,
      };
      const result = await api<Book>(
        book ? '/api/books/' + book.id + '/versions' : '/api/books',
        'POST',
        input,
      );
      await refresh();
      onClose();
      notify(
        book
          ? 'Edition ' + result.editions[0].version + ' published'
          : 'Added ' + result.editions[0].title,
      );
      go('/');
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={book ? 'New edition' : 'Add book'}
      onClose={busy ? () => {} : onClose}
      className="publish-dialog"
    >
      <form onSubmit={submit}>
        <div className="dialog-body">
          {book && (
            <p className="subtle">
              Edition {current!.version + 1} will keep earlier editions, bookmarks and reading
              positions available.
            </p>
          )}
          <div className="segments">
            <button
              type="button"
              aria-pressed={!paste}
              onClick={() => {
                setPaste(false);
                setError('');
              }}
            >
              <Upload />
              Upload file
            </button>
            <button
              type="button"
              aria-pressed={paste}
              onClick={() => {
                setPaste(true);
                setError('');
              }}
            >
              <FileText />
              Paste text
            </button>
          </div>
          {paste ? (
            <div className="paste">
              <div className="row">
                <label htmlFor="content">Content</label>
                <Select
                  name="Format"
                  value={format}
                  onChange={setFormat}
                  options={[
                    { label: 'Markdown', value: 'markdown' },
                    { label: 'HTML', value: 'html' },
                    { label: 'Plain text', value: 'text' },
                  ]}
                />
              </div>
              <textarea
                id="content"
                required
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={
                  format === 'html'
                    ? '<h1>Chapter One</h1>\n<p>It began…</p>'
                    : format === 'markdown'
                      ? '# Chapter One\n\nIt began…'
                      : 'Paste your text here…'
                }
                rows={5}
              />
            </div>
          ) : (
            <>
              <input
                ref={pick}
                type="file"
                aria-label="Book file"
                hidden
                accept=".epub,.html,.htm,.xhtml,.md,.markdown,.txt"
                onChange={(e) => selectFile(e.target.files?.[0])}
              />
              <button
                className={'dropzone' + (drag ? ' dragging' : '')}
                type="button"
                onClick={() => pick.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDrag(true);
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDrag(false);
                  selectFile(e.dataTransfer.files[0]);
                }}
              >
                {file ? (
                  <>
                    <File />
                    <strong>{file.name}</strong>
                    <small>Choose a different file</small>
                  </>
                ) : (
                  <>
                    <Upload />
                    <strong>Choose a file or drop it here</strong>
                    <small>EPUB, HTML, Markdown, or plain text</small>
                  </>
                )}
              </button>
            </>
          )}
          <div className="pair">
            <label className="field">
              Title
              <input
                value={title}
                maxLength={240}
                placeholder={
                  file?.name.toLowerCase().endsWith('.epub') ? 'From EPUB' : 'Book title'
                }
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label className="field">
              Author
              <input
                value={author}
                maxLength={180}
                placeholder="Author name"
                onChange={(e) => setAuthor(e.target.value)}
              />
            </label>
          </div>
          <TagInput value={tags} setValue={setTags} />
          {book && (
            <label className="field">
              Edition note
              <input
                value={note}
                maxLength={320}
                placeholder="What changed? (optional)"
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          )}
          <div className="upload-cover">
            {cover && <img src={cover} alt="Selected cover" />}
            <label className="text-action">
              <ImagePlus size={17} />
              {cover ? 'Change cover' : 'Add cover'}
              <input
                className="visually-hidden"
                aria-label="Cover image"
                type="file"
                accept="image/jpeg,image/webp,image/png,image/gif"
                onChange={(e) => void selectCover(e.target.files?.[0])}
              />
            </label>
            {cover && (
              <button
                type="button"
                className="icon"
                aria-label="Remove cover"
                onClick={() => setCover('')}
              >
                <X size={16} />
              </button>
            )}
          </div>
          {(error || offline) && (
            <p role="alert" className="error">
              {offline ? 'Reconnect to publish a book.' : error}
            </p>
          )}
        </div>
        <div className="dialog-foot">
          <button type="button" className="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="primary" disabled={busy || offline}>
            {busy ? 'Publishing…' : action}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function Confirm({
  title,
  children,
  action,
  onConfirm,
  onClose,
}: Close & { title: string; children: ReactNode; action: string; onConfirm: () => Promise<void> }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true);
    try {
      await onConfirm();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }
  return (
    <Dialog title={title} onClose={onClose} className="confirm">
      <div className="dialog-body">
        {children}
        {error && <p className="error">{error}</p>}
      </div>
      <div className="dialog-foot">
        <button className="secondary" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button className="danger" disabled={busy} onClick={submit}>
          {action}
        </button>
      </div>
    </Dialog>
  );
}

export function Editions({ book, close }: { book: Book; close: () => void }) {
  return (
    <div className="editions">
      {book.editions.map((e) => (
        <div className="edition" key={e.version}>
          <a
            href={resume(book, e)}
            onClick={(event) => {
              follow(event);
              close();
            }}
          >
            <BookOpen size={18} />
            <div>
              <strong>Edition {e.version}</strong> ·{' '}
              {new Date(e.added).toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })}
              <small>
                {e.format === 'text'
                  ? 'Text'
                  : e.format === 'markdown'
                    ? 'Markdown'
                    : e.format.toUpperCase()}{' '}
                · {e.pageCount.toLocaleString()} {e.pageCount === 1 ? 'page' : 'pages'}
                {e.progress ? ' · Page ' + e.progress.page : ''}
              </small>
              {e.note && <p>{e.note}</p>}
            </div>
          </a>
          <a
            href={contentPath(book.id, e.version) + '/source'}
            download
            className="icon"
            aria-label={'Download source for edition ' + e.version}
            title="Download source"
          >
            <Download size={17} />
          </a>
        </div>
      ))}
    </div>
  );
}

function BookDetails({ onClose, book }: Close & { book: Book }) {
  const { open, refresh, notify, change, offline } = useApp();
  const [tags, setTags] = useState(book.tags.join(', '));
  const [remove, setRemove] = useState(false);
  const [error, setError] = useState('');
  const e: Edition = book.editions[0];
  const url = '/api/books/' + book.id;
  async function saveTags(event: FormEvent) {
    event.preventDefault();
    try {
      await api(url + '/tags', 'PUT', { tags: uniqueTags(tags.split(',')) });
      await refresh();
      onClose();
      notify('Tags saved');
    } catch (err) {
      setError(message(err));
    }
  }
  function status(done: boolean) {
    change({
      id: book.id,
      version: e.version,
      kind: 'progress',
      value: done ? { page: e.pageCount, part: 0, finished: true, updated: Date.now() } : null,
    });
    onClose();
    notify(done ? 'Marked as finished' : 'Reading progress reset');
  }
  if (remove)
    return (
      <Confirm
        title="Remove book?"
        action="Remove book"
        onClose={() => setRemove(false)}
        onConfirm={async () => {
          await api(url, 'DELETE');
          await refresh();
          onClose();
          notify('Book removed');
        }}
      >
        <p>
          This will permanently remove <strong>{e.title}</strong> and all its editions, bookmarks
          and reading positions.
        </p>
      </Confirm>
    );
  return (
    <Dialog title="Book details" onClose={onClose}>
      <form onSubmit={saveTags}>
        <div className="dialog-body">
          <div className="book-summary">
            <Cover edition={e} small />
            <div>
              <h3>{e.title}</h3>
              <p>{e.author}</p>
              <a
                className="text-action"
                href={resume(book)}
                onClick={(event) => {
                  follow(event);
                  onClose();
                }}
              >
                {e.progress?.finished
                  ? 'Read again'
                  : e.progress
                    ? 'Resume reading'
                    : 'Start reading'}
                <ArrowUpRight size={15} />
              </a>
            </div>
          </div>
          <TagInput value={tags} setValue={setTags} />
          <div>
            <div className="row">
              <strong>Editions</strong>
              <button
                className="text-action"
                type="button"
                onClick={() => open({ type: 'publish', book })}
              >
                <CirclePlus size={16} />
                New edition
              </button>
            </div>
            <Editions book={book} close={onClose} />
          </div>
          <div className="row status-controls">
            {!e.progress?.finished && (
              <button type="button" className="secondary slim" onClick={() => status(true)}>
                <Check size={15} />
                Mark finished
              </button>
            )}
            {e.progress && (
              <button type="button" className="secondary slim" onClick={() => status(false)}>
                <RotateCcw size={15} />
                Mark unread
              </button>
            )}
          </div>
          {error && <p className="error">{error}</p>}
        </div>
        <div className="dialog-foot">
          <button
            className="remove"
            type="button"
            disabled={offline}
            onClick={() => setRemove(true)}
          >
            <Trash2 size={16} />
            Remove
          </button>
          <button type="submit" className="primary" disabled={offline}>
            Save tags
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function Rename({ onClose, tag }: Close & { tag: string }) {
  const { notify, refresh } = useApp();
  const [value, setValue] = useState(tag);
  const [remove, setRemove] = useState(false);
  const [error, setError] = useState('');
  async function update(to: string | null) {
    await api('/api/tags', 'PATCH', { from: tag, to });
    await refresh();
    onClose();
    notify(to ? 'Tag updated' : 'Tag removed');
  }
  if (remove)
    return (
      <Confirm
        title="Remove tag?"
        onClose={() => setRemove(false)}
        action="Remove tag"
        onConfirm={() => update(null)}
      >
        <p>Remove “{tag}” from every book? Your books will stay in the library.</p>
      </Confirm>
    );
  return (
    <Dialog title="Edit tag" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void update(value).catch((err) => setError(message(err)));
        }}
      >
        <div className="dialog-body">
          <label className="field">
            Tag name
            <input
              autoFocus
              required
              value={value}
              maxLength={48}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          <small>Renaming to an existing tag will combine the two.</small>
          {error && <div className="error">{error}</div>}
        </div>
        <div className="dialog-foot">
          <button className="remove" type="button" onClick={() => setRemove(true)}>
            <Trash2 size={15} />
            Remove tag
          </button>
          <button className="primary" disabled={!value.trim() || value === tag}>
            Save changes
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function Feed({ onClose, tag }: Close & { tag?: string }) {
  const { library } = useApp();
  const [selected, setSelected] = useState(tag || '');
  const tags = uniqueTags(library.books.flatMap((b) => b.tags)).sort();
  const url =
    location.origin + '/rss.xml' + (selected ? '?tag=' + encodeURIComponent(selected) : '');
  return (
    <Dialog title="RSS feed" onClose={onClose}>
      <div className="dialog-body">
        <p className="subtle">
          Subscribe in your RSS reader to see new books and editions as they’re published.
        </p>
        <div className="row">
          <strong>Include</strong>
          <Select
            name="Feed tag"
            onChange={setSelected}
            value={selected}
            icon={<Rss size={16} />}
            options={[
              { label: 'All books', value: '' },
              ...tags.map((t) => ({ label: t, value: t })),
            ]}
          />
        </div>
        <div className="link-field">
          <a href={url} target="_blank" rel="noreferrer">
            {url}
            <ArrowUpRight size={15} />
          </a>
          <CopyButton label="Copy feed" value={url} />
        </div>
        {library.secured && (
          <small>
            {library.access?.feed === false ? (
              'Open the feed while signed in. External RSS access is disabled.'
            ) : (
              <>
                Use HTTP Basic with username <b>videre</b> and your{' '}
                {library.access ? 'read-only feed key' : 'access key'} as the password.
              </>
            )}
          </small>
        )}
      </div>
    </Dialog>
  );
}

export function Appearance() {
  const { theme, setTheme } = useApp();
  const options: [Theme, string, typeof Sun][] = [
    ['paper', 'Paper', Sun],
    ['sepia', 'Sepia', BookOpen],
    ['dark', 'Night', Moon],
  ];
  return (
    <div className="segments" aria-label="Appearance">
      {options.map(([id, name, Icon]) => (
        <button key={id} aria-pressed={id === theme} onClick={() => setTheme(id)}>
          <Icon />
          {name}
        </button>
      ))}
    </div>
  );
}

function SettingsPanel({ onClose }: Close) {
  const { library, open, refresh, logout, notify, offline } = useApp();
  const [confirm, setConfirm] = useState(false);
  const count = library.books.filter((b) => b.sample).length;
  const url = location.origin + (library.access ? '/api/mcp' : '/mcp');
  if (confirm)
    return (
      <Confirm
        title="Remove starter books?"
        onClose={() => setConfirm(false)}
        action="Remove books"
        onConfirm={async () => {
          await api('/api/starter', 'DELETE');
          await refresh();
          onClose();
          notify('Starter books removed');
        }}
      >
        <p>
          This permanently removes {count} starter {count === 1 ? 'book' : 'books'} and their
          bookmarks and progress. Your imports and revised editions will stay.
        </p>
      </Confirm>
    );
  return (
    <Dialog title="Settings" onClose={onClose}>
      <div className="dialog-body settings">
        <strong>Appearance</strong>
        <Appearance />
        <div className="group">
          <div className="row">
            <strong>RSS feed</strong>
            <button className="text-action" onClick={() => open({ type: 'feed' })}>
              Subscribe
              <Rss size={15} />
            </button>
          </div>
          <small>Follow all publications or choose a single tag.</small>
        </div>
        <div className="group">
          <strong>MCP access</strong>
          {library.access?.mcp === false ? (
            <small>
              External MCP access is disabled. Set VIDERE_API_KEY on your server to enable it.
            </small>
          ) : (
            <>
              <small>
                Connect a Streamable HTTP client
                {library.secured ? ' using your API key as a Bearer token' : ''}. Older clients can
                use /sse.
              </small>
              <div className="link-field">
                <span>{url}</span>
                <CopyButton label="Copy URL" value={url} />
              </div>
            </>
          )}
        </div>
        <div className="group">
          <strong>
            <Laptop size={17} /> Offline reading
          </strong>
          <small>
            Open an edition once while connected to save it on this device. Bookmarks and reading
            progress sync on reconnection.
          </small>
          {!window.matchMedia('(display-mode: standalone)').matches && (
            <small>
              Use your browser’s Install app or Add to Home Screen action to keep Videre within
              reach.
            </small>
          )}
        </div>
        {!!count && (
          <button className="remove" disabled={offline} onClick={() => setConfirm(true)}>
            <Trash2 size={16} />
            Remove starter books ({count})
          </button>
        )}
        {library.secured && (
          <button
            className="secondary"
            disabled={offline}
            onClick={() => void logout().catch((err) => notify(message(err)))}
          >
            <LogOut size={17} />
            Sign out and clear offline books
          </button>
        )}
      </div>
    </Dialog>
  );
}

export function Dialogs({ layer }: { layer: Layer }) {
  const { open } = useApp();
  const onClose = () => open(null);
  switch (layer.type) {
    case 'publish':
      return <Publish book={layer.book} onClose={onClose} />;
    case 'details':
      return <BookDetails book={layer.book} onClose={onClose} />;
    case 'rename':
      return <Rename tag={layer.tag} onClose={onClose} />;
    case 'feed':
      return <Feed tag={layer.tag} onClose={onClose} />;
    case 'settings':
      return <SettingsPanel onClose={onClose} />;
  }
}
