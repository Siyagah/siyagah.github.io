# Handover — sync review, 12 Dec 2026 (branch `claude/sync-review-20261212`)

For the Siyagah Architect. Written by the siyagah-building thread, which the owner asked: "check and review Siyagah syncing issues. And fix."

## What I found
- No new sync report from the owner since J201. The only open sync job is J201 (yellow bar): its fix is live (v06.17, J204); the owner
  still has to reload the Chrome that shows the bar, with one Siyagah tab open.
- One gap left in J204 (read in the code, not seen on a device): when a writer gives up waiting for the Web Lock (`_DC_LOCK_MS`,
  a frozen background tab holding it), two writers can still race, and the older one's manifest is put over the newer one even
  though the newer one's sweep has already deleted the older one's pieces. That is the J201 damage again.

## What changed (v06.19, number is yours to change at merge)
- `index.html`: `_pcWriteRaw` now commits through `_pcCommit` (one transaction: count the pieces, check for a newer whole manifest,
  then put). See the CHANGELOG entry for the three outcomes.
- `tools/pc-commit-unit.mjs`: 16 node checks against fake-indexeddb (16/16 here).
- Version: meta 06.19, sw.js `v06.19.01`, CLAUDE.md "Current version". ship-check 17/17.

## Not done (please)
- **No browser check ran** (this session cannot download Chromium). Before merging (D8): block 175 in full, then 148 and the full app-check.
- CLAUDE.md "five most recent rounds" line and the PCF record are left to you.
- Seen, not changed: if the journal salvage in `_dcRepair` holds a deletion the cloud has not got yet, the gate re-check after the
  salvage fails ("the cloud read changed while salvaging") and the automatic repair does not try again; the button works once the
  deletion has been pushed. Rare; worth a line in J201 if you agree.
