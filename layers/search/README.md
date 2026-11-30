# search

The search layer owns the search box in the message list toolbar and the advanced search page. The page searches one folder with IMAP UID SEARCH by from, to, cc, subject, body or all.

- `server/api/search.get.js`: `GET /api/search`. Runs `MailStore.search`, then `MailStore.summaries` for one page of uids.
- `pages/search.vue`: the search page at `/search?folder=&q=&where=&page=`. The URL holds the query and the page, so Back and reload work.
- `components/SearchBox.global.vue`: the search box in the message list toolbar (a `listTool`). Typing filters the open folder's list as you type (300 ms after the last key; Enter at once; empty shows the whole folder). It emits `filter(text)`; the list sends it as `q` to `GET /api/messages`, which searches Subject, From and To on the IMAP server (SORT with OR criteria), so matches on every page show, paged and sorted like the list. Its magnifying glass button opens the advanced search page.
- `components/SearchForm.vue`: the form (words, field, folder).
- `components/SearchResults.vue`: the result rows, in the columns from the list prefs, with paging.
- `stores/search.js`: the last query and page, kept while the user reads a message.
- `plugins/search.js`: adds the text and registers `SearchBox` as a list tool.

Tests: `npx vitest run layers/search`. Playwright: `test/e2e/search.spec.js`.
