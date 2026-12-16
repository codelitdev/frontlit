---
"@frontlit/page-builder": patch
---

Header links (logo, nav links, CTA) now pass `eagerPrefetch` to the host link component, so a host can prefetch them as soon as they are visible. `NavLink` and `PageBuilderLinkProps` accept the new optional `eagerPrefetch` prop.
