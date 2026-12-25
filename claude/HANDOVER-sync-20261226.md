# Handover: v06.28, the sync loop (26 Dec 2026, Sydney)

Written by the main chat's thread, which built v06.28 while the Siyagah Architect (session_01PL2xbMFE4PaiPngejUNLBY) was idle.
The Architect: read this, then `CHANGELOG.md` → v06.28. Raise anything you disagree with on the PR or in your next round.

## Why
The owner's screenshots (26 Dec, about 9 am Sydney): PC, tablet and phone with three different section counts and Zab counts;
the tablet's banner "Firebase is not accepting changes right now … free daily limit"; the phone "Aw, Snap!" ~10 s after opening.
The owner: "FIX these ISSUES and the SYNC problems for once and for all."

## Cause (proven in block 182a with the fake cloud)
1. `initSync` starts the main doc listener before `_s1ReadStart`, so the first snapshot arrives while the reader is "starting":
   `_s1CanSkipBlob()` is false and the WHOLE blob is read at every opening, on every device (memory: the phone's crash; reads).
2. A fallback blob (`s1fb`) is never replaced while devices sync by recs, so case 1 hits every opening for ever.
3. A device whose reader has not caught up writes the whole notebook as a new fallback blob on every push after 2 min, and every
   other device reads it whole: write limit, then the others' read limit, then their gates shut and they write whole blobs too.
4. Per-device shares (30,000 reads / 15,000 writes) were each most of the PROJECT's daily limit.

## What v06.28 does
See `CHANGELOG.md` (a)–(g). Key functions, all in the block just before `_pullRemote`: `_blobSkip`, `_blobWait`/`_blobFlush`,
`_blobDone`/`_blobTry`/`_blobTryEnd` (localStorage `siyagah-blob-v1`), `_blobClear` (called at the end of a seeded full `_s1Exec`),
`_blobTooBig` (in `_pushWrite`), `_blobText` (🩺 row). Per-page compaction in `_s1OnSnap`. `_BIG_READS` 12,000, `_BIG_WRITES` 5,000.
🏠 ▾ → 🆕 Version History: the `_VH` array (newest first; one object per release, at the top).

## What the owner should check (after it is live)
1. Open Siyagah on the **computer first** and leave it open a few minutes (it clears the fallback mark on the cloud copy).
2. Then the tablet, then the phone. The phone should open without "Aw, Snap!".
3. Over the next day the three devices' section counts and Zab counts should become the same.
4. Then, and only then, duplicates: 🧰 → 🧹 Find duplicate notes (dry run first; ticked copies go to Trash, restorable).
   The phone's Evernote 17,761 vs the tablet's 8,631 looks like copies, but nothing has been deleted: that is the owner's call.

## Next (Architect)
- J208 R1c (packs reader + seeding + switch on), `claude/SYNC-PACKS-PLAN.md`: still the way to make a brand-new device's whole read
  cheap. v06.28 removes the loops; it does not make a 30,000-record first read cheaper (it now spreads over days at 12,000 a day).
- J225 rest: a FRESH device's first read still holds each page's text between merges (nothing local to compare with).
- Imports still write one rec per note and are not budgeted (an 8,600-note import = 8,600 writes): packs fix that too.
- Known failures on main: see `claude/HANDOVER-architect-20261221.md`.

## Tests run on this branch
`--only` 8,30,32,35,36,38,51,52,54,105,106 and 107,111,146,156,163,167,173,175,176,179,180,181,182 — results in the PR body.
