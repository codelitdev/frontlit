---
"@frontlit/text-editor": patch
---

When a document starts with a block that can't hold the cursor (an image, a custom block, a list, a table, a divider), the editor shows a click target above it. Clicking puts the gap cursor there, or an empty paragraph above a list, blockquote or table, so there is a way to add text above a leading block with the mouse. The saved content doesn't change until you type.
