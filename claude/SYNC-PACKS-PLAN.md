# Sync from the roots — "packs" (J208, target v07.00)

Written by the Architect, 19 Dec 2026, after the owner's three screenshots (PC, tablet, phone all different;
"Firebase is not answering reads … free daily limit" on tablet and phone): "dig deep, FIX this once and for all.
Not a shadow fix but fix from the roots."

## Diagnosis (measured from the code and the owner's own numbers)

- Since v04.88 the cloud copy is **one Firestore document per record** (`notebooks/{nb}/recs/<coll>~<id>`).
- The owner's notebook is now ~30,000–35,000 notes + folders (phone: Evernote 17,751 + OneNote 3,503 + Keep 2,801 + …).
- The free Firebase plan allows **~50,000 reads and ~20,000 writes a day for the whole project**, all devices together.
- Every whole-notebook read (a new device, a re-read of a replica that fell behind, the 12-hour check) costs
  **one read per record ≈ 30,000–35,000 reads**: ONE such read by ONE device uses ~2/3 of the day.
- Every import writes one document per note (8,600 Evernote notes = 8,600 writes) and **every other device then
  reads each of them** (×2 devices = 17,200 reads).
- When the limit is reached, reads are refused until 7 pm Sydney. Devices that could not read keep sending, the
  others cannot receive, and the three copies drift apart (PC: Evernote section 0 folders, tablet 555 / 8,630 notes,
  phone 555 / 17,751). Next day the catch-up spends the budget again → the cycle never ends.
- J175, J176, J196, J206 and the budget counters (`_bg`, `_BIG_READS`) all worked **inside** this design to ration
  reads. They cannot fix it: the cost of a whole read grows with every note the owner adds.

**Root cause: the cloud format's cost is proportional to the number of records, and the free quota is fixed.**

## The fix: packs

Records are grouped into a FIXED number of pack documents. The cost of reading or importing then depends on the
number of packs (a few hundred), not on the number of notes (tens of thousands).

- `notebooks/{nb}/packs/{p}`, `p` = `0…255` = a stable hash of the record key (`<coll>~<id>`) mod 256, plus `h`
  (the head, today's `_head~0`, Zabs ride in it).
- A pack doc: `{z: Bytes(gzip(JSON {key: rec})), n, at: serverTimestamp, b, v}` — `rec` is exactly today's rec body
  (`sig`, the record JSON, `gone`), so `_s1OnSnap`'s merge rules stay the same.
- A record whose gzip is over ~200 KB keeps today's `recparts` pieces; the pack holds a pointer.
  A pack approaching 900 KB spills its largest records the same way (never over Firestore's 1 MiB).
- **Write:** per push, group the changed records by pack; per touched pack ONE transaction: read the pack, put my
  records in, write it (1 read + 1 write per pack). Two devices writing the same pack are serialised by Firestore.
- **Read:** listener on `packs` `where at > cursor`; a received pack is unpacked into the same replica
  (`siyagah-s1-v1`) record by record, and the FULL replica is merged as today (the S1 rule is unchanged).
- **Cost after:** a whole read ≈ 257 reads (was ~33,000); an import of 8,600 notes ≈ 256 writes, and each other
  device reads ≤ 256 packs (was 8,600 each). Everyday editing: 1 read + 1 write per push, and each other device
  reads 1 pack (larger download, ~150 KB, instead of 1 small doc).

## Safety (I1, I2, I8)

- Additive: `recs` stays. While any device runs a build older than v07.00 (a rec or blob written by it in the
  last 30 days), a v07 device writes BOTH packs and recs (the S1c pattern). A v07 reader whose packs are absent
  reads recs as today.
- The first v07 device (gate: reader caught up, full replica merged) seeds the packs from its merged copy
  (256 writes). A pack written is never "known" until read back once (lesson: the sig map is a belief).
- Nothing in `mergeDB()` changes. Tombstones/Trash ride as today. A partial notebook never reaches the cloud
  (the `_frPartial` gate stays).
- Checks: the two/three-device fake cloud (`tools/s1-fake.mjs`) counts reads and writes; a 30,000-record notebook
  must read whole in ≤ 300 reads; every existing sync block passes; two devices editing different notes in one
  pack both survive; a v06 device and a v07 device stay in step.

## Rounds (as built; replaces the first list, 28 Dec 2026)

1. **R1a v06.26** the format, **R1b v06.27** the per-push writer (kept, off: `_pkEvery()`), **R1c v06.31** the keeper and the whole read. The packs came out narrower than planned
   above: they serve the WHOLE read; `recs` stays the everyday channel.
2. **v07.00** the packs switched on, after measuring, with the self-check on every device.
3. **R2 (next)** the everyday pack listener/writer, so an import costs packs, not notes. `recs` stays while an older build is active.
4. **R3** the owner's check on the three devices: the section counts match.
