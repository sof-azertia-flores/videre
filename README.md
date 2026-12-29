# Videre

A personal reading library for EPUB, HTML, Markdown and plain text. Publish from the browser or an MCP client, organize books with tags and follow new editions by RSS. The reader gives continuous text stable page numbers that work across desktop, phone and MCP.

![Videre library with the Moby-Dick opening and a shelf of classic books](docs/library.jpg)

## Run locally

Use Node.js 24 LTS and npm. Node runs the TypeScript server directly and provides SQLite. All fonts, artwork and starter texts ship with the project.

```sh
npm ci
npm run build
npm start
```

Open [Videre on this computer](http://127.0.0.1:3000/). The first start prepares [twelve starter books](starter/README.md). For an empty library, run `VIDERE_STARTER=0 npm start` on the first launch of a new database. You can also remove starter books under **Settings**. Your imports and starter books with a saved draft or your own added editions stay in the library.

## Publish and organize

1. Choose **Add book**. Upload a file or paste HTML, Markdown or plain text. Supply a title if the source has none. You can add an author, cover image and comma-separated tags.
2. Open the book from its cover. Search the library by title, author or tag. Switch between the grid and list, or sort by last opened, date added, title or author.
3. Choose **…** on a book to edit its tags, mark it finished or unread, or download an edition’s source. **New edition** adds a revision without overwriting earlier page references. Each edition keeps its own bookmarks and reading position.
4. Use **Tags** to rename a tag, merge it with another, remove it from all books or subscribe to its feed.

![A flat two-page desktop spread with a faint center divider](docs/reader.jpg)

## Read across screens

Publishing divides the text once into numbered pages and stores them with the edition. Each link includes the book ID, edition and page, such as [Moby-Dick, edition 1, page 1](http://127.0.0.1:3000/read/moby-dick/1/1). The same page contains the same passage on every device. Line breaks can differ. Small screens or large text can divide one page into several views, indicated by `1/2`, `2/2` and so on. The optional `?part=` in a URL is a zero-based hint for the current screen.

Desktop uses a two-page spread when there is room. Choose **Aa** for a single page, font, text size, line spacing and Paper, Sepia or Night mode. Turn pages with the arrows or swipe horizontally. Select the page number to jump to a page, or use the progress slider. The contents panel also lists bookmarks. Internal links offer a return to the previous reading position.

| Key | Action |
| --- | --- |
| `←` or `Page Up` | Previous view |
| `→`, `Page Down` or `Space` | Next view |
| `Home` or `End` | First or last page |
| `B` | Toggle the current page’s bookmark |
| `/` | Search the open book or library |
| `Esc` | Close a panel or return to the library |

### Listen to a book

Open a book, select the headphones in the toolbar, then press **Play**. The reader follows the narration through pages and chapters. Use the skip buttons for individual passages, change playback speed, or open **Listening options** to select a voice and restart a page. Pause and resume from the current word when supported, or from the current passage. The browser remembers a listening position per edition on this device. Closing the player, manual page navigation and leaving the reader stop playback.

Speech uses the browser’s speech synthesis service. Automatic selection prefers an installed voice in the book’s language. An online voice may send text to its speech provider. For offline reading, install a local voice and cache the edition first. Voice availability and playback with a locked screen vary by browser and device.

### Mobile installation and offline reading

Use a production build served over HTTPS, or localhost for development on the same machine. In Safari use **Share → Add to Home Screen**. In a Chromium browser choose **Install app** or **Add to Home screen**.

Open an edition online first. The service worker caches the app, and the reader saves that edition and its embedded images on the device. Reading positions and bookmarks queue offline and sync when the server becomes reachable. Publishing, source downloads and tag edits require a connection. Browser storage limits and eviction apply. Keep regular backups of the server database.

<p>
  <img src="docs/mobile-library.jpg" width="275" alt="Videre phone library">
  <img src="docs/mobile-reader.jpg" width="275" alt="The same first page of Moby-Dick on a phone">
</p>

## Connect other tools

- **RSS** is at [`/rss.xml`](http://127.0.0.1:3000/rss.xml). The RSS button and **Settings** let you copy an all-books feed or a per-tag feed, such as [`/rss.xml?tag=Adventure`](http://127.0.0.1:3000/rss.xml?tag=Adventure).
- **MCP** supports Streamable HTTP at `/api/mcp` with an API key, the original `/mcp` route, legacy SSE at `/sse` and local stdio. [Connection examples and tool arguments](docs/integrations.md) cover publishing, version selection, searches, progress and bookmarks. Use [chapter tools](docs/integrations.md#chapter-updates) to search, read, edit or insert one chapter at a time. Edits accumulate in a private draft. Call `publish_draft` once to release the finished edition.
- **HTTP** clients can publish JSON and read structured pages from the [same library API](docs/integrations.md#http-api).

## Hosting and privacy

Videre has a single library. It defaults to loopback with no login. Anyone who can reach an unprotected server can change its contents. **Set a strong `VIDERE_PASSWORD` before exposing it to a network**, or use an authenticated private proxy. Use HTTPS for access from another device. Serve the app at the root of its own origin.

| Setting | Default | Purpose |
| --- | --- | --- |
| `HOST` or `--host` | `127.0.0.1` | Address to listen on |
| `PORT` or `--port` | `3000` | HTTP port |
| `VIDERE_ORIGIN` or `--origin` | Local HTTP origin | External origin for trusted host checks, RSS and MCP links, and secure cookies |
| `VIDERE_DB` | `data/videre.sqlite` in the project | SQLite file. Use an absolute path when running multiple processes |
| `VIDERE_STARTER` | `1` | Set to `0` before initialization to skip sample content |
| `VIDERE_PASSWORD` | Unset | Reader password. Enables session authentication for the GUI and REST API |
| `VIDERE_API_KEY` | Unset | Separate Bearer credential for MCP agents. Requires `VIDERE_PASSWORD` |
| `VIDERE_FEED_KEY` | Unset | Separate read-only credential for RSS. Requires `VIDERE_PASSWORD` |
| `VIDERE_TOKEN` | Unset | Legacy shared credential for all interfaces. Use alone for compatibility |

Generate a different random value for each secret. For example, run `openssl rand -hex 32` separately for each value. Keep them in your service's secret store. When a password is set, leaving out the MCP key disables network MCP, and leaving out the feed key limits RSS to signed-in browsers. To migrate an existing installation, remove `VIDERE_TOKEN` when setting the new credentials and update each client.

For example, with a reverse proxy on the same host, configure your credentials in the service environment, then run `npm start -- --origin https://books.example.org`. Forward that hostname and all routes to `127.0.0.1:3000`. Allow 34 MiB request bodies and turn off proxy buffering for `/sse`. If a separate proxy needs a non-loopback listener, pass `--host 0.0.0.0` and restrict network access appropriately.

The browser exchanges the password for an HttpOnly, SameSite=Strict session, valid for up to 30 days or until the server restarts. Offline copies live in browser storage and are readable on that device. On a shared device use **Sign out and clear offline books** after syncing. Protect the database, backups and any machines that run the stdio server separately.

For a consistent backup, stop the web server and all stdio processes, then copy the database directory including any SQLite sidecar files. Restore the directory while the processes are stopped. The database holds originals, covers, images, editions, tags, progress and bookmarks. Display preferences stay on the device.

## Development

```sh
npm run dev
npm run check
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

The development server uses Vite with hot reload. The service worker is enabled only in production. To run the full browser suite, install the Playwright Firefox and WebKit browsers as well, then run `VIDERE_ALL_BROWSERS=1 npm run test:browser`. Tests use isolated databases and a local test server on port 3178. `npm run format` formats the source.

[Import rules and limits](docs/integrations.md#publication-format) · [Starter texts and artwork](starter/README.md)
