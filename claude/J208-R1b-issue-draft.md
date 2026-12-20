@claude

## J208 R1b: the pack WRITER, switched off (v06.26)

This is round 2 of 3 of J208. Design: `claude/SYNC-PACKS-PLAN.md` on `main`. R1a (v06.25, PR #374) added the format: `_pkOf`, `_pkEnc`/`_pkDec`, `_pkMerge`, `_pkFit`, `_pkOn()` (OFF) and `_pkStat`, in one block after `_s1AtMs` in `index.html`.

**This round adds ONLY the writer.** It writes packs **in addition to** `recs`, and only while `_pkOn()` is true. The switch stays OFF in this round. With the switch off, the app must behave exactly like v06.25. No reader, no seeding, no change to `_s1Plan`, `_s1OnSnap`, the sig map's meaning, or `mergeDB()`. Those are R1c.

### Budget: push the branch early
- Make your **first commit and push within 10 turns**: the version bump plus an empty `_pkWrite` stub. Then push after each step below.
- The workflow stops at 90 minutes; work that is not pushed is lost.
- Open the PR as soon as block 180 passes.

### What to build
1. **Where it plugs in.** `_s1Exec` (`index.html`, `async function _s1Exec`) builds `work` = `[key, r|null]` and writes rec docs through `add()` and `commit()`. After the final `await commit()` (just before the `_zhSent` line), add:
   ```js
   if(_pkOn()){ try{ await _pkWrite(nb, work, xo); }catch(err){ _pkStat.err=String(err&&err.message||err); console.warn('packs: write skipped:',err); } }
   ```
   A pack failure must **never** fail the push, re-dirty anything, change `m.s`/`m.p`, or show a toast. In this round `recs` is still the sync.
2. **`_pkWrite(nb, work, xo)`** goes in the R1a block.
   - Group `work` by `_pkOf(key)`, then build each entry exactly as the rec doc is built:
     - Normal record: `{c, id, sig, o?, j, b}`.
     - Deleted record (`r` is null): a null put. `_pkMerge` already turns it into a gone entry.
     - Record over `_S1_INLINE_MAX`: see step 3.
     - No `ver` and no `at` in an entry; `t` is set by `_pkMerge`.
   - For each touched pack, run ONE `_syncFsDb.runTransaction`:
     - `tx.get(packs.doc(p))` (`packs = nb.collection('packs')`).
     - `old = await _pkDec(data)`, `oldAt = _s1AtMs(data.at)`.
     - `body = _pkMerge(old, oldAt, puts)`.
     - `{body, spill} = await _pkFit(body)`. If anything spills, run step 3 for those keys, then `_pkFit` again.
     - `tx.set(ref, Object.assign(await _pkEnc(body), {n: Object.keys(body.r).length, at: serverTimestamp(), b: _S2_BUILD(), v: 1}))`.
   - Count one `_pkStat.rd.packs++` per `tx.get` and one `_pkStat.wr.packs++` per committed pack.
   - Yield with `_yieldTask()` between packs.
3. **Pieces for a large or spilled entry.**
   - Write the JSON's base64 (`_b64enc`) in `_S1_PART` pieces to `nb.collection('packparts').doc(key+'~'+g+'~'+i)`, with `g = _syncNewGen()`. **Never write to `recparts`**: its clean-up in `commit()` deletes generations that the rec doc no longer names, and that would break a pack.
   - Write the pieces with a batch committed **BEFORE** the transaction that names them. Then the entry is `{c, id, sig, o?, b, n: <number of PIECES>, g}` with no `j`.
   - **Fix from R1a:** `_pkFit` stores the text length in `n` on a spilled entry, but in `recs`, `n` means the number of pieces. After writing the pieces, set `n` to the piece count and `g` to the generation, and delete `sp`. An entry must never be left with `sp:true`.
   - Pieces are never deleted in this round (R2 cleans them up).
4. **The `t` rule (do not change `_pkMerge`).**
   - New and replaced entries get `t:null`.
   - On the next rewrite of a pack, an entry read with `t:null` takes the previous pack `at`.
   - An entry carried along unchanged keeps its own `t`.
   - The transaction re-runs `_pkMerge` on every retry: it must start from the doc read in that attempt, never a copy kept from an earlier attempt.
5. **🩺 Diagnostics.** When `_pkStat.err` is set, `_pkStatText()` adds ` · last pack error: <text>`. Nothing else changes in the UI.

### Block 180: `tools/sync-packs-writer-j208.mjs`, registered in `tools/app-check.mjs` after 179
Use the two-device fake cloud (`tools/s1-fake.mjs`, `recsOnly: true`, as in block 179). Turn the switch on per page with `window.__pkOn = true` **only** in the checks that need it.

- **180a: switch off.** After an edit and a push, no `packs/` or `packparts/` doc exists, and `_pkStat.*.packs` is 0. Ordinary sync works.
- **180b: switch on, one edit.** Exactly one pack is written, and the counters show 1 read and 1 write. Decoding that pack (`_pkDec`) gives the note's entry with the same `sig` and `j` as its `recs` doc, and `t === null`.
- **180c: two edits.** A second edit to a different note **in the same pack** leaves both entries present. The first entry's `t` now equals the first write's pack `at` in ms. Use `_pkOf` to pick two note ids that land in one pack.
- **180d: two devices.** A and B each edit a different note in the same pack and push at the same time. Both entries survive (the transaction serialises them).
- **180e: a deletion.** A deleted note becomes a gone entry (`gone:true, sig:'gone'`).
- **180f: a large note.** A note over `_S1_INLINE_MAX` (set it lower through a test hook if needed): its pieces are in `packparts`, the entry has `n` = the piece count and `g`, with no `j` and no `sp`. Joining the pieces and decoding them gives the note's JSON exactly.
- **180g: a pack failure.** Make the fake refuse `packs/` writes (or throw inside `_pkWrite`). The push still succeeds, the note still reaches B through `recs`, and the 🩺 row names the error.
- **180h: no page errors.** 0 page errors at 390, 820 and 1440.

Also run `--only 179,180,51,107,176` and paste the totals.

### Rules
- Bump the version to **v06.26** in all three places.
- Add a `CHANGELOG.md` entry and update `CLAUDE.md`'s "Current version" line. Do not add a "five most recent rounds" entry (the Architect does that).
- `ship-check` must pass.
- PR body: `Refs #372`, the version, and the totals.
- Do not merge.
