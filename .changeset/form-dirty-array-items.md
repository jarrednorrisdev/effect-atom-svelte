---
"effect-atom-svelte": patch
---

A form field's `dirty` in an array item now compares with that item's own initial value, wherever the item has moved. Removing or moving items no longer marks the other items' fields dirty. An item added since (by `append` or `replace`) has no initial value, so its fields read dirty.
