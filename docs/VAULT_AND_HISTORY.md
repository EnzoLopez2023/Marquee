# The Vault and file history

## The Vault (`/vault`)

An explorer for every movie file in every Plex movie library: folders, tiers,
genres, sizes, scores, the 4K library, and titles that no longer have a video
file. It is a **daily snapshot**, not a live view: opening the page never reads
Plex (the Library page does that).

- Once a day, after `VAULT_SNAPSHOT_HOUR` (default 4) in `VAULT_TIME_ZONE`
  (default `America/New_York`), production reads every Plex movie library,
  records the file history, and stores the result as that day's snapshot. If a
  library fails to load, the partial snapshot is kept and retried hourly; a
  partial read never replaces a complete one.
- **Snapshot now** (`POST /api/vault/snapshot`) takes it immediately and
  replaces today's snapshot, for example after moving files.
- `GET /api/vault/library?day=YYYY-MM-DD` returns a stored snapshot (the latest
  by default). The page data is kept for the last 14 days; per-folder counts and
  sizes (`vault_folder_stats`) are kept for every day.
- **Since yesterday** compares the snapshot with the previous complete one:
  titles and size per folder with the change, and the file events between the
  two snapshots behind those numbers (moved Tier 2 → Nino's Favorites, added,
  gone, deleted through Marquee). **Folder history** charts titles or size per
  folder group, or one folder, across all daily snapshots.
- When the snapshot tables are first created, past days are seeded from the
  file history (the state at each day's last successful scan).
- **Export email copy** downloads the same page as one self-contained HTML file
  with the data embedded. It opens in any browser without signing in.
- Responses contain NAS file paths, so the routes need the same access as the
  duplicates scan: the `duplicate_delete` role and the Command center feature.

## File history

Every Plex read is compared with the `media_files` table and the differences are
written to `media_file_events`, which is append-only:

| Event | Meaning |
|---|---|
| `added` | A file appeared (the first scan marks every file "first history scan"). |
| `moved` | A file disappeared and a file with the same size and movie appeared elsewhere. |
| `removed` | A file is no longer in Plex. |
| `deleted` | A file was deleted through the Duplicates feature (copied from `plex_action_log`, including deletes made before history existed). |
| `returned` | A file that was gone is back. |

`media_files` rows are never deleted: a file that goes away is marked `gone` with
a reason. A scan that sees fewer than half the known files, or where a library
failed to load, records what it saw but marks nothing gone, so an offline drive
cannot wipe the trail.

History is recorded with each Vault snapshot (daily, or **Snapshot now**;
`POST /api/history/snapshot` does the same). `GET /api/history/events?q=` searches the trail.

## Same-movie check for duplicate deletes

Before deleting, Marquee compares the title and year in the folder and file
names and the running times of the copy to delete and the copy to keep. If
they clearly disagree (different years, different titles, or running times
more than 20% and 12 minutes apart, excluding samples), the delete is refused
with `NOT_SAME_MOVIE` and the scan marks the group for manual review. This
catches files Plex has matched to the wrong movie, such as Hellraiser:
Hellseeker filed under Hellraiser (1987).
