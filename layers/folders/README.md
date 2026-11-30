# folders

The folders layer owns the Folders section of Options at `/options/folders`: create, rename, move, delete and subscribe folders, and show folder sizes with subtotals. Special folders, and folders that hold one, cannot be renamed or deleted. Deleting a folder also deletes its subfolders.

- `components/FoldersPanel.vue` is the section. It loads the tree from core's `GET /api/folders`, first without sizes, then with `sizes=1`.
- Each folder row has two view toggles that save at once: threads (`list.threadFolders`) and collapsed (`folders.collapsed`). `components/FoldersDisplaySettings.vue` sets the unseen counts (`folders.unseenNotify`, `folders.unseenType`). `lib/prefs.js` writes a whole prefs section and keeps its other entries.
- `components/` also has the table and the create, rename and delete dialogs.
- `pages/folders.vue` sends the old `/folders` URL to `/options/folders`.
- `server/api/folders.{post,patch,delete}.js` are the folder change routes. Their checks are in `server/lib/folders.js`.
- `lib/tree.js` has the tree helpers (subtotals, name checks, size format) that the section and the routes share.
- `plugins/folders.js` registers the section with `registerOptionsPanel` and adds the layer's text (`lib/messages.js`).

Tests: `npx vitest run layers/folders`. The browser test is `test/e2e/folders.spec.js`.
