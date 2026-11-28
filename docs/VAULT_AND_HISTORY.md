# The Vault and file history

## The Vault (`/vault`)

An explorer for every movie file in every Plex movie library: folders, tiers,
genres, sizes, scores, the 4K library, and titles that no longer have a video
file. It reads Plex directly, so it is always current.

- `GET /api/vault/library` returns the rows the page renders. `?refresh=1`
  forces a new Plex read; otherwise a read from the last 10 minutes is reused.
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

History snapshots run when the Vault loads, from `POST /api/history/snapshot`,
and every 6 hours in production. `GET /api/history/events?q=` searches the trail.

## Same-movie check for duplicate deletes

Before deleting, Marquee compares the title and year in the folder and file
names and the running times of the copy to delete and the copy to keep. If
they clearly disagree (different years, different titles, or running times
more than 20% and 12 minutes apart, excluding samples), the delete is refused
with `NOT_SAME_MOVIE` and the scan marks the group for manual review. This
catches files Plex has matched to the wrong movie, such as Hellraiser:
Hellseeker filed under Hellraiser (1987).
