# mail

The mail layer owns the main mail view: the folder pane, the message list with sort, threads and paging, the reader with the HTML cleaner and the sandboxed iframe, message actions (move, copy, delete, flags, delete and next), view source, part downloads, list actions and read receipts. It also owns the prefs sections list and folders.

For the AI assistant (phase 4) the list and the reader publish what the user looks at to `this.$pageContext` (`shared/page-context.js`): the list `{ view, folder, selection }` (view `list`, or `search` for a source), the reader `{ view: message, message }`. On `movesAccepted` the list drops the moved rows and loads again, and the reader goes back to the list when its message moved. Without `$pageContext` nothing changes (`lib/page-context.js`).
