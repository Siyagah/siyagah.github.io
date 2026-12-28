# J07 — several sheets in one table (plan, 28 Dec 2026; not built)

Two rounds, so each can be checked on its own.

## Round A: sheet tabs
- **Stored (additive, inside `data-sg`):** the top level stays exactly today's sheet (it is sheet 1). New keys: `name` (sheet 1's name, absent =
  "Sheet1") and `more:[{name, rows, cols, cells, colW, frz, mg, cr, flt}]` for sheets 2 onwards. No `more` = today's table, byte for byte.
  An older build shows and edits sheet 1 and keeps `more`, because it writes back the whole parsed object (`changed()` stringifies `S`).
  Prove that with a check against the previous build before release.
- **Snapshot (`_sgStaticHTML`):** every sheet, each under its name once there is more than one, so search, Save File, export and older builds show
  all the values. One sheet: unchanged.
- **Screen (`_sgMount`):** a tab row under the grid: the names, ＋, and a ⋯ on the open tab (Rename, Move left/right, Delete with a confirm; the last
  sheet cannot be deleted). Which sheet is open is per mount, never stored (opening a note must not change it). Read view can switch tabs too.
  Phone: the row scrolls sideways, every tab at least 44 px high.
- **Where `S` is used as "the sheet":** keep `S0` = the stored object and make `S` the open sheet, so the grid code does not change. Undo frames,
  `changed()`, CSV in/out (acts on the open sheet) and `_sgCellHasContent` callers must use `S0` where they mean the whole table.
  Sheet 1 is `S0` itself, so `more` must be left out of anything that replaces sheet 1 (CSV open, sort, clear).
- Checks: 390 / 820 / 1440, real taps; two-device merge unaffected (the table travels inside the note); old build keeps `more`.

## Round B: formulas across sheets
- `Sheet2!A1`, `'My sheet'!A1:B3`, whole columns and rows (keep the open end, close it with `shut()`).
- `SGE.evaluate(state)` needs a view of all sheets; each sheet keeps its own cache; circular references across sheets give the usual error.
- Insert/delete of rows or columns, and a sheet rename or delete, rewrite references in **every** sheet (`REFRE` must carry the sheet name through;
  a deleted sheet gives `#REF!`). Reference values from an independent engine go in `tools/sheet-functions-j07.json`.
