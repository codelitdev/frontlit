---
"@frontlit/page-builder": minor
---

`PageBuilder` takes a `blockStarterSettings` prop: an app's own starter copy for new blocks, keyed by block name (such as its hero title or FAQ questions). It's written into a block when the block is added, and into the starter layout of a blank page, so the copy is stored with the page. `createWidgetInstance` and `createDefaultLayout` accept it too. Block defaults are unchanged, so existing pages render exactly as before.
