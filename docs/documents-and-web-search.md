# Documents and web search

Two ways agents look things up: in papers you give them, and on the web. Both work for every
agent on every engine, with nothing extra to install.

## Documents

**Settings → Documents** is a library for manuals, policies, letters and notes (PDFs and text
files). Add them once and any agent can look things up in them when you ask, for example
"what does the dishwasher manual say about error E24?".

- Agents get three tools: `search_documents`, `read_document` and `list_documents`. They are
  told to say which document an answer came from.
- Tick **Only for me** to keep a document private. Otherwise everyone in the household's agents
  can use it.
- The page has a search box that runs the same search the agents use, so you can check what
  they will find.
- Search matches words (Postgres full-text search), so it needs no extra AI model. Use the
  words that appear in the document.
- Scanned PDFs that are only pictures of pages have no text and are refused. Run them through
  OCR first.
- Two documents can't share a name: a second `manual.pdf` becomes `manual (2).pdf`.

## Look up a manual

Add a searchable PDF in **Settings → Documents** and start a new chat. Include the exact
filename, model number, and what you need. For example, ask this after saving a manual.

> In Service guide.pdf, find the table for model QX17. Which revisions does it cover?
> Quote the matching row, give the PDF page, and say if the model is missing.

Check the page in your viewer. The first physical page is page 1, including covers and
blank pages. The printed page number can differ. For a public PDF, ask for a link ending
in `#page=N`. The web reader supports searchable PDFs up to 20 MB.

For [local planning and review](local-models.md#planning-and-checking-answers), save the
manual first and send a text-only question. Attaching a file directly skips those extra passes.

## Web search

Every agent has `search_web` and `read_web_page`. Choose the search under
**Settings → General → Web search** (owners and admins), where there is also a **Test** button:

- **DuckDuckGo** (the default): needs no setup. DuckDuckGo has no official service for apps, so
  Shipmate reads its results page, and it can be limited for a while if you search a lot.
- **My own SearXNG**: steadier. Paste your SearXNG address; it has to allow the `json` format
  (add `json` under `search: formats:` in SearXNG's `settings.yml`; see
  [SearXNG's search settings](https://docs.searxng.org/admin/settings/settings_search.html)).
- **Off**.

`read_web_page` reads a public page as text, and can be turned off on the same page. It only
goes to the public web: addresses on your home network are refused, also after a redirect, and
the page is loaded only from the address that was checked.

Use `find` to look for a word or phrase in the readable text of a web page or PDF.
The search ignores case and treats punctuation literally. On a web page, the reader
searches from the `from` offset and returns text around the first match. If there is
no match, it says so and still returns the excerpt at that offset. Use the suggested
next offset without `find` to keep reading. Only PDFs use the `page` option.

The MCP catalog also has search servers (SearXNG, Brave) if you prefer those.
