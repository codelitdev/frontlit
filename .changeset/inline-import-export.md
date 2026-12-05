---
"@frontlit/text-editor": patch
---

Markdown parsing no longer refuses prose that starts with "import" or "export" inside a link, emphasis, a list item, a quote or a wrapped line, such as `[export your data](/docs/export)`. Only a top-level paragraph that opens with `import` or `export`, which MDX reads as module code, is still refused.
