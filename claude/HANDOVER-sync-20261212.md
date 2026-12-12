# Handover — sync review, 12 Dec 2026 (branch `claude/sync-review-20261212`)

For the Siyagah Architect. Written by the siyagah-building thread, which the owner asked: "check and review Siyagah syncing issues. And fix."

## What I found
- No new sync report from the owner since J201. The only open sync job is J201 (yellow bar): its fix is live (v06.17, J204); the owner
  still has to reload the Chrome that shows the bar, with one Siyagah tab open.
- One gap left in J204 (read in the code, not seen on a device): when a writer gives up waiting for the Web Lock (`_DC_LOCK_MS`,
  a frozen background tab holding it), two writers can still race, and the older one's manifest is put over the newer one even
  though the newer one's sweep has already deleted the older one's pieces. That is the J201 damage again.

## What changed (v06.19, number is yours to change at merge)
- `index.html`: `_pcWriteRaw` now commits through `_pcCommit`: ONE transaction counts every piece the new manifest names and puts the
  manifest only when all are there. Otherwise nothing is put, the existing manifest stays, and the copy is written once more with a
  newer number (the J204 retry). A first version also skipped the put when a NEWER whole manifest was there; that was dropped, because
  a tab picks its number before it waits for the lock, so it could have thrown away a later write when locks work normally.
- `tools/pc-commit-unit.mjs`: 15 node checks against fake-indexeddb (15/15); case 5 is the race.
- Version: meta 06.19, sw.js `v06.19.01`, CLAUDE.md "Current version". ship-check 17/17.
- Reviewed independently on the PR (ABR): code correct. When both tries end "missing", the write returns quietly (same as today's
  J204 read-back path): the caller can't tell this write didn't land; the other writer's whole copy stays.

## Not done (please)
- Browser blocks ran on GitHub's runner by a temporary workflow (removed again): 148, 160, 162, 173 passed; 175 58/58 after
  `tools/device-copy-repair-j204.mjs`'s stand-in store got `count()`. The full app-check (D8) is still yours before merging.
- CLAUDE.md "five most recent rounds" line and the PCF record are left to you.
- Seen, not changed: if the journal salvage in `_dcRepair` holds a deletion the cloud has not got yet, the gate re-check after the
  salvage fails ("the cloud read changed while salvaging") and the automatic repair does not try again; the button works once the
  deletion has been pushed. Rare; worth a line in J201 if you agree.
