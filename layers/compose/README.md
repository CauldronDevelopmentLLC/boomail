# compose

The compose layer owns the compose page: the From list with wildcard entries, reply From matching, signatures that swap with From (each address has its own) and an Add signature button, many-file uploads, drafts every 30 s, and send. Send, Save draft and Discard go back to the list the user came from (core's `lib/return-to-list.js`). It owns the compose prefs section.

## AI assistant (phase 4)

When core gives `this.$pageContext` (`shared/page-context.js`), the compose page:

- publishes `{ view: 'compose', draft }` with the draft fields once the message loads, again 300 ms after each change, and clears it on leave;
- serves `insert(text, { at })`, only once init has loaded (From, signature and quote in place). At `'cursor'` the text goes at the body cursor (after a selection, so no text is lost), or before the signature when the user left no cursor. At `'top'` it goes first in the body, above the signature and the quote, with one blank line after it; the cursor ends after the text;
- serves `replace(fields)`: sets only the fields given (`to`, `cc`, `subject`, `body`, and `from` when one of the user's entries owns it).

Both mark the draft dirty, so autosave picks them up. Without `$pageContext` compose works as before. The helpers are in `utils/page-draft.js`.

Open in compose: the pane opens a normal compose (`mode=reply`, `reply-all` or `forward` on the original's folder and uid, or new), waits with `whenServing()`, then inserts the text at `'top'`. Send then marks the original answered or forwarded and returns to its folder. A saved draft still reopens with its In-Reply-To, References and From entry (`test/send/draft-reopen.test.js`).
