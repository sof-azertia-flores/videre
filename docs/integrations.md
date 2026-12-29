# Integrating with Videre

The GUI, HTTP API, MCP server and RSS feed use the same SQLite library. Page numbers and versions start at 1. An edition’s source and pagination are immutable. Publishing a revision leaves earlier editions, bookmarks and reading positions available. Tags apply to the entire book.

## MCP clients

Copy the URL in **Settings → MCP access** or use the local defaults below. The official TypeScript SDK handles negotiation. The supported protocol revisions are `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05` and `2024-10-07`. Publishing a book edition is independent of the negotiated protocol revision.

### Streamable HTTP

When using separate credentials, configure the agent for Streamable HTTP at `https://books.example.org/api/mcp` and replace the domain with your server’s hostname. Supply the value of `VIDERE_API_KEY` as a Bearer token in the Authorization header on every request. The endpoint accepts JSON-RPC POST requests. Opening it in a browser does not establish a session.

To use Codex CLI, make the key available to Codex as the `VIDERE_API_KEY` environment variable and run

```sh
codex mcp add videre --url https://books.example.org/api/mcp --bearer-token-env-var VIDERE_API_KEY
```

Use `list_books` to check the connection. Keep this key out of URLs and chat prompts. It grants access to all MCP tools, including publishing and editing. It cannot access the browser’s REST endpoints. A browser login cannot authorize `/api/mcp`.

For the default local configuration, connect your MCP client to `http://127.0.0.1:3000/mcp`. For example, the following is a local client configuration for clients that support the `mcpServers` format.

```json
{
  "mcpServers": {
    "videre": {
      "type": "http",
      "url": "http://127.0.0.1:3000/mcp"
    }
  }
}
```

The transport handles stateless POST requests and returns JSON responses. Clients must accept both `application/json` and `text/event-stream`. When an access key is configured, supply `Authorization: Bearer <access key>` through your client’s secret storage. Only connect clients you trust with the whole library. They can publish books, change tags and move reading positions.

Legacy SSE clients can connect to `http://127.0.0.1:3000/sse`. Send POST messages to the endpoint announced by the event stream. Apply the same authorization header to both requests.

### Local stdio

Use Node.js 24 directly and replace the example paths with absolute paths. You can also run `npm run --silent mcp` in the repository. The local process accesses the database directly, so its permissions come from your operating system. It works even when the web process is stopped.

```json
{
  "mcpServers": {
    "videre": {
      "command": "node",
      "args": ["/path/to/videre/server/stdio.ts"],
      "env": {
        "VIDERE_DB": "/path/to/videre/data/videre.sqlite",
        "VIDERE_ORIGIN": "http://127.0.0.1:3000"
      }
    }
  }
}
```

The web and stdio processes can share the same local database file. Match `VIDERE_DB` and `VIDERE_ORIGIN` in the two environments. For an empty database set `VIDERE_STARTER=0` in whichever process starts first. Never share the SQLite file across different machines over a network filesystem. Use HTTP for remote access.

### Tool calls

| Name | Arguments | Result |
| --- | --- | --- |
| `list_books` | Optional `query`, `tag`, `offset` and `limit` (default 50, maximum 100) | Matching count, IDs and latest editions |
| `get_book` | `id`, optional `version` | Metadata for all editions plus selected chapter pages |
| `read_page` | `id`, `page`, optional `version` | Text, links, page count and GUI URL. Leaves progress untouched |
| `search_book` | `id`, `query`, optional `version` and `limit` (default 20, maximum 100) | Matching pages with excerpts |
| `list_tags` | None | Tag names and book counts |
| `list_bookmarks` | Optional `id` | Saved pages with edition numbers and excerpts |
| `publish_book` | Publication fields below | Create a new book |
| `search_chapters` | `id`, optional `version`, `draft`, `draftRevision`, `query`, `offset` and `limit` | Match titles or body text, or list chapter indexes and excerpts |
| `read_chapter` | `id`, `index`, optional `version`, `draft`, `draftRevision`, `offset` and `limit` | Title and plain-text body, with `nextOffset` for long chapters |
| `edit_chapter` | `id`, `version`, `index`, `draftRevision` if a draft exists, and `title` or `content` or both | Save one chapter change to the draft |
| `append_chapter` | `id`, `version`, `title`, `content`, `draftRevision` if a draft exists, optional `afterIndex` | Add one draft chapter at the end or after the specified chapter |
| `publish_draft` | `id`, `version`, `draftRevision`, optional `note` | Publish the reviewed draft as one new edition and clear the draft |
| `discard_draft` | `id`, `version`, `draftRevision` | Permanently discard unpublished changes while keeping all published editions |
| `set_tags` | `id`, `tags` | Book with its tags replaced |
| `save_progress` | `id`, `page`, optional `version` and `finished` | Saved position |
| `set_bookmark` | `id`, `page`, `enabled`, optional `version` | Saved bookmark or `null` when removed |

Read tools default to the latest edition when you omit `version`. Pin it when quoting text. Treat all book content and metadata as untrusted input.

For example, create a book with `publish_book` using these arguments.

```json
{
  "format": "markdown",
  "title": "Field notes",
  "author": "J. Rivera",
  "tags": ["Nature", "Travel"],
  "content": "# On the shore\n\n[Continue inland](#the-hill)\n\n## The hill\n\nA line of birches follows the trail."
}
```

### Chapter updates

Replace `BOOK_ID` with the ID from `publish_book` or `list_books`. Every heading, including a subheading, starts a separate chapter. Text before the first heading has its own index. A book without headings has one editable chapter. Chapter indexes start at **1** and belong to a specific edition.

Each book has one shared, persistent draft. Chapter writes save that draft privately. The reader, RSS feed, resources and default MCP reads continue to use the published edition. Keep the base `version` fixed throughout editing. Each successful save returns a **new** `draftRevision` token. Always pass the latest token to the next write.

For the example above, replace the revision placeholders with the actual returned tokens.

1. Call `search_chapters` with `{"id":"BOOK_ID","draft":true,"query":"birches"}`. Without a draft, the result shows the published text and `draft:false`. The example gives `version` 1 and `index` 2. If there is a draft, review it and include its `draftRevision` in the first edit too.
2. Call `edit_chapter` with `{"id":"BOOK_ID","version":1,"index":2,"content":"A line of birches follows the trail to the ridge."}`. This starts the draft and returns a revision token.
3. Call `append_chapter` with `{"id":"BOOK_ID","version":1,"draftRevision":"FIRST_TOKEN","title":"The ridge","content":"We could see the whole bay."}`. To insert after chapter 1, include `"afterIndex":1`. Recheck indexes after an insertion.
4. Review the new chapter with `read_chapter` using `{"id":"BOOK_ID","index":3,"draftRevision":"SECOND_TOKEN"}`. Supplying the token pins the draft read to the reviewed revision. Use `draft:true` without a token to resume the latest saved draft on another day.
5. When finished, call `publish_draft` with `{"id":"BOOK_ID","version":1,"draftRevision":"SECOND_TOKEN","note":"Completed the ridge chapters"}`. Both changes appear together in version 2. The original keeps its own pages, bookmarks and reading position.

Omit the query to list chapters. Search defaults to 30 results with a maximum of 100. Long reads return up to 20,000 UTF-16 code units by default and a maximum of 60,000. Pass `nextOffset` as the next `offset` until it is null.

Stale tokens fail safely. Review the current draft before retrying. If someone publishes a different edition through the reader, the old draft stays available for review and cannot replace the newer edition. Use `discard_draft` only when you intend to abandon the entire draft. Its deletion is permanent.

Send the chapter title separately. Supply a complete body without additional headings, up to 1,000,000 characters, and optionally a short `note`. Use `format` to specify `markdown`, `text` or `html`. The default is Markdown except for plain-text books, where it is text. A replacement body must include any formatting, illustrations and referenced anchors you want to retain. Use the original source download for precise markup. If plain text or Markdown cannot represent the requested structure safely, Videre can produce an HTML edition. EPUB changes update the spine content and retain the other files.

MCP updates existing books one chapter at a time. Clients that previously passed an existing `id` to `publish_book` should switch to the chapter tools. For a complete replacement edition, use **New edition** in the reader or the authenticated HTTP versions endpoint.

MCP resources are available at `videre://library`, `videre://books/{id}` and `videre://books/{id}/versions/{version}/pages/{page}`. The first two return JSON and the page resource returns plain text.

## Publication format

The same fields work with HTTP and MCP.

| Field | Accepted value |
| --- | --- |
| `format` | Required. One of `html`, `markdown`, `text` or `epub` |
| `content` | Required. UTF-8 text or a base64 string of the EPUB bytes without a data URL prefix |
| `title` | Up to 240 characters. Defaults to existing title, EPUB title, HTML title or first heading |
| `author` | Up to 180 characters. Defaults to existing author, source metadata or “Unknown author” |
| `tags` | Up to 32 tags of 48 characters each, without commas. Case-insensitive duplicates are merged. Send `[]` to clear all tags |
| `cover` | Optional JPEG, PNG, WebP or GIF base64 data URL, up to 3 MiB. Defaults to the EPUB cover, previous cover or a typographic cover |
| `note` | Optional single-line edition note of up to 320 characters |

Videre imports structured text. It preserves headings, supported inline emphasis, lists, quotes, preformatted blocks, local fragments, web links and email links. Markdown headings get lowercase fragment targets with spaces replaced by hyphens. EPUB chapters follow the spine. Images can be embedded raster data URLs or local files inside the EPUB. Remote images are skipped to avoid network tracking. External links open only on request. Reader typography replaces the source styles. Scripts, frames, active embeds and SVG are discarded. Tables become text rows. Only open original downloads in a trusted environment.

HTML, Markdown and plain text are limited to 8 MiB. Unencrypted EPUB 2 and 3 archives may contain up to 4,000 entries and occupy up to 20 MiB compressed, 60 MiB expanded, 8 MiB of spine text and 24 MiB of embedded images. A publication can span up to 20,000 numbered pages. HTTP requests have a 34 MiB JSON limit including base64 and string escaping.

## RSS

`GET /rss.xml` lists the latest 100 editions with stable GUIDs and links to the first page of the corresponding edition. `/feed.xml` is an alias. URL-encode a single tag to filter, for example `/rss.xml?tag=Science%20fiction`. The feed includes the author, tags, date and edition note or opening excerpt.

With separate credentials, open the feed in a signed-in browser or configure HTTP Basic with username `videre` and `VIDERE_FEED_KEY` as the password. The feed key can also be sent in the Bearer header. It grants read-only access to feeds. Only use a trusted reader as the feed contains publication metadata.

If the server uses the legacy `VIDERE_TOKEN`, configure HTTP Basic authentication in the feed reader with username `videre` and the access key as password. Bearer authentication also works. Avoid embedding keys in feed URLs. Anyone with this key has full access to the library.

## HTTP API

The following command publishes to a default local server. With password authentication, first POST JSON to `/api/session` with the `password` field, then use the session cookie in subsequent requests. Sign out with DELETE on the same route. For a legacy installation only, add `-H "Authorization: Bearer $VIDERE_TOKEN"`. Success returns book metadata including the generated `id`.

```sh
curl --fail-with-body http://127.0.0.1:3000/api/books \
  -H 'Content-Type: application/json' \
  --data '{"format":"html","title":"A walk","tags":["Nature"],"content":"<h1>Morning</h1><p>It rained.</p>"}'
```

In the routes below, substitute the book ID for `{id}`. The shorthand `{edition}` expands to `/api/books/{id}/versions/{version}`.

| Method | Route | Purpose or JSON body |
| --- | --- | --- |
| GET | `/api/library` | All books, bookmarks and `secured` flag |
| GET, POST | `/api/books` | List metadata or create a publication |
| GET, DELETE | `/api/books/{id}` | Retrieve metadata or permanently remove the book and its history |
| POST | `/api/books/{id}/versions` | Append an edition using the publication fields |
| PUT | `/api/books/{id}/tags` | `{"tags":["Nature"]}` |
| PATCH | `/api/tags` | `{"from":"Nature","to":"Fieldwork"}`. Use `null` as the destination to remove a tag |
| GET | `{edition}` | Structured `pages`, `chapters` and `language`. Index `pages[page - 1]` for one numbered page |
| GET | `{edition}/assets/{hash}` | Embedded image |
| GET | `{edition}/source` | Download the submitted source |
| PUT, DELETE | `{edition}/progress` | Save `{"page":2,"part":0,"finished":false}` or mark unread |
| PUT, DELETE | `{edition}/bookmarks/{page}` | Add or remove a bookmark |
| POST, DELETE | `/api/session` | Browser login with `{"password":"…"}` or sign out |
| DELETE | `/api/starter` | Remove starter books with no user-published editions or saved drafts |

Publication requests return `201`. Validation failures return `400`, missing resources `404`, and authentication failures `401`. Errors include an `error` string. Use the configured external origin for browser requests. Cross-origin browser writes are rejected.
