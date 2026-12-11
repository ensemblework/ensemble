---
name: layouts
title: Tiles and the current workspace
when: add, remove, move, resize or configure tiles/widgets on Today, Board and Context; what is on this screen
tools: hub_read_surface, hub_read_layout, hub_edit_layout, hub_list_projects
match: \b(tiles?|widgets?|dashboard|layout|resize|rearrange|this screen|this view|open surface)\b
---
What is on screen: hub_read_surface. Tiles: hub_read_layout with surface today, board or context gives the document, its version and the tile types available.

Then hub_edit_layout with the same surface and version and the edits: add (type, and optionally size, config, index), update (size, config), move (a zero-based index), remove (the tile). Keep every tile they did not mention. When the version changed, read again.
- Profile desks size tiles in c (3 to 12 columns) and r (2 to 8 rows). The Board overview has its own types, at most four tiles, sized in c and r (rows of 80 px). Context edits the active tab.
- Only the alternate widgets view has sizes s, m, l, xl, slots and per-tile filters: use view widgets only when editing that view.
- Entries inside a tile are records (hub_add_desk_item, hub_update_desk_item, tasks, reminders), not new tiles.
