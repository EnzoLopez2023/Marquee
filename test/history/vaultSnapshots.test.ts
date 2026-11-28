import express from 'express'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMediaHistory } from '../../server/domain/history/mediaHistory.js'
import { collectPlexFiles } from '../../server/domain/history/plexFiles.js'
import { createVaultSnapshots, localParts, PAYLOAD_DAYS, vaultFolderOf } from '../../server/domain/history/vaultSnapshots.js'
import { temporaryDatabase, withServer } from '../helpers.js'

const mocks = vi.hoisted(() => ({ plexJson: vi.fn(), plexFetch: vi.fn() }))
vi.mock('../../server/clients/plex.js', () => mocks)
const { createVaultRouter } = await import('../../server/routes/vault.js')

const TZ = 'America/New_York'
// 2026-11-27 and 2026-11-28, 06:00 New York time.
const DAY1 = Date.UTC(2026, 10, 27, 11)
const DAY2 = Date.UTC(2026, 10, 28, 11)

const item = (ratingKey: string, title: string, year: number, file: string, size: number) => ({
  ratingKey, guid: `plex://movie/${title}`, title, year, duration: 7_200_000,
  Media: [{ id: `m${ratingKey}`, videoResolution: '1080', Part: [{ id: `p${ratingKey}`, file, size }] }],
})
const filesFrom = (...items: any[]) => collectPlexFiles([{ section: { key: '1', title: 'Movies' }, metadata: items }])
const row = (f: string, t: string, b: number, fc = 1) => ({ f, t, b, fc, n: t })

const handles: Array<ReturnType<typeof temporaryDatabase>> = []
const setup = () => {
  const handle = temporaryDatabase()
  handles.push(handle)
  return { db: handle.db, history: createMediaHistory(handle.db), snapshots: createVaultSnapshots(handle.db, { timeZone: TZ }) }
}
afterEach(() => { while (handles.length) handles.pop()!.cleanup() })
beforeEach(() => { mocks.plexJson.mockReset() })

describe('vault snapshot helpers', () => {
  it('maps a file to its Vault folder', () => {
    expect(vaultFolderOf('P:\\Movies\\__Tier2\\Heat (1995)\\heat.mkv')).toBe('__Tier2')
    expect(vaultFolderOf('\\\\?\\P:\\4K\\Dune (2021)\\dune.mkv')).toBe('4K')
    expect(vaultFolderOf('R:\\Emma. (2020)\\emma.mkv')).toBe('R:')
  })

  it('uses the local calendar day of the configured time zone', () => {
    expect(localParts(Date.UTC(2026, 10, 28, 3), TZ)).toEqual({ day: '2026-11-27', hour: 22 })
    expect(localParts(DAY2, TZ)).toEqual({ day: '2026-11-28', hour: 6 })
  })
})

describe('daily snapshots', () => {
  it('shows a move from Tier 2 to Nino\'s Favorites as -1 / +1 with the move behind it', () => {
    const { history, snapshots } = setup()
    const heat = item('1', 'Heat', 1995, 'P:\\Movies\\__Tier2\\Heat (1995)\\heat.mkv', 9_000)
    const locke = item('2', 'Locke', 2013, 'P:\\Movies\\__Tier2\\Locke (2013)\\locke.mkv', 4_000)
    history.recordSnapshot(filesFrom(heat, locke), { now: DAY1 - 1 })
    snapshots.save({ takenAt: DAY1, source: 'scheduled', complete: true, failedLibraries: [], historyRunId: null,
      payload: { movies: [row('__Tier2', 'Heat', 9_000), row('__Tier2', 'Locke', 4_000)], k4: [], missing: [] } })

    const moved = item('1', 'Heat', 1995, "P:\\Movies\\_Nino's Favorites\\Heat (1995)\\heat.mkv", 9_000)
    const added = item('3', 'Drive', 2011, 'P:\\Movies\\__Tier1\\Drive (2011)\\drive.mkv', 2_000)
    history.recordSnapshot(filesFrom(moved, locke, added), { now: DAY2 - 1 })
    snapshots.save({ takenAt: DAY2, source: 'scheduled', complete: true, failedLibraries: [], historyRunId: null,
      payload: { movies: [row("_Nino's Favorites", 'Heat', 9_000), row('__Tier2', 'Locke', 4_000), row('__Tier1', 'Drive', 2_000)], k4: [], missing: [] } })

    const changes = snapshots.changes('2026-11-28')!
    expect(changes.since).toBe('2026-11-27')
    const byFolder = Object.fromEntries(changes.folders.map((folder) => [folder.f, folder]))
    expect(byFolder.__Tier2).toMatchObject({ titles: 1, dTitles: -1, dBytes: -9_000 })
    expect(byFolder["_Nino's Favorites"]).toMatchObject({ titles: 1, dTitles: 1, dBytes: 9_000 })
    expect(byFolder.__Tier1).toMatchObject({ titles: 1, dTitles: 1 })
    expect(changes.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'moved', t: 'Heat', from: '__Tier2', to: "_Nino's Favorites", files: 1 }),
      expect.objectContaining({ kind: 'added', t: 'Drive', from: null, to: '__Tier1' }),
    ]))
    expect(changes.events).toHaveLength(2)

    const series = snapshots.series()
    expect(series.map((point) => point.day)).toEqual(['2026-11-27', '2026-11-28'])
    expect(series[1]!.folders.__Tier2).toEqual([1, 1, 4_000])
  })

  it('keeps one snapshot per day and never lets an incomplete read replace a complete one', () => {
    const { snapshots } = setup()
    const save = (takenAt: number, complete: boolean, movies: any[]) => snapshots.save({
      takenAt, source: 'manual', complete, failedLibraries: complete ? [] : ['Movies'], historyRunId: null, payload: { movies, k4: [], missing: [] } })
    save(DAY2, true, [row('__Tier1', 'A', 1)])
    expect(save(DAY2 + 60_000, false, [])).toEqual({ day: '2026-11-28', stored: false })
    save(DAY2 + 120_000, true, [row('__Tier1', 'A', 1), row('__Tier1', 'B', 1)])
    expect(snapshots.days()).toHaveLength(1)
    expect(snapshots.get('2026-11-28')!.payload!.movies).toHaveLength(2)
  })

  it(`keeps page data for the last ${PAYLOAD_DAYS} days and folder stats for all of them`, () => {
    const { snapshots } = setup()
    for (let index = 0; index < PAYLOAD_DAYS + 3; index++) {
      snapshots.save({ takenAt: DAY1 + index * 86_400_000, source: 'scheduled', complete: true, failedLibraries: [], historyRunId: null,
        payload: { movies: [row('__Tier1', 'A', index)], k4: [], missing: [] } })
    }
    const days = snapshots.days()
    expect(days.filter((day) => day.hasPayload)).toHaveLength(PAYLOAD_DAYS)
    expect(snapshots.series()).toHaveLength(PAYLOAD_DAYS + 3)
    expect(days.at(-1)!.hasPayload).toBe(false)
  })

  it('seeds past days of folder history from the file trail', () => {
    const { db, history, snapshots } = setup()
    history.recordSnapshot(filesFrom(item('1', 'Heat', 1995, 'P:\\Movies\\__Tier2\\Heat (1995)\\heat.mkv', 9_000)), { now: DAY1 })
    db.prepare(`UPDATE media_history_runs SET finished_at = ?`).run(DAY1)
    expect(snapshots.backfillFromHistory(DAY2)).toBe(1)
    expect(snapshots.series()).toEqual([{ day: '2026-11-27', takenAt: DAY1, folders: { __Tier2: [1, 1, 9_000] } }])
    expect(snapshots.latestDay()).toBeUndefined()
    expect(snapshots.backfillFromHistory(DAY2)).toBe(0)
  })
})

describe('vault routes', () => {
  const plexLibrary = (...items: any[]) => (path: string) => Promise.resolve(path === '/library/sections'
    ? { MediaContainer: { Directory: [{ key: '1', title: 'Movies', type: 'movie' }] } }
    : { MediaContainer: { Metadata: items } })

  it('serves the stored snapshot without reading Plex', async () => {
    const { db } = setup()
    mocks.plexJson.mockImplementation(plexLibrary(item('1', 'Heat', 1995, 'P:\\Movies\\__Tier2\\Heat (1995)\\heat.mkv', 9_000)))
    const vault = createVaultRouter(db, { timeZone: TZ, snapshotHour: 0 })
    const app = express().use(express.json()).use(vault.router)
    await withServer(app, async (base) => {
      expect(await (await fetch(`${base}/api/vault/library`)).json()).toMatchObject({ empty: true })
      expect(mocks.plexJson).not.toHaveBeenCalled()

      const taken = await (await fetch(`${base}/api/vault/snapshot`, { method: 'POST' })).json()
      expect(taken.stored).toBe(true)
      const calls = mocks.plexJson.mock.calls.length

      const body = await (await fetch(`${base}/api/vault/library`)).json()
      expect(mocks.plexJson.mock.calls.length).toBe(calls)
      expect(body).toMatchObject({ empty: false, day: taken.day, complete: true })
      expect(body.movies).toEqual([expect.objectContaining({ t: 'Heat', f: '__Tier2', trail: [expect.objectContaining({ event: 'added' })] })])
      expect(body.movies[0].tk).toBeUndefined()
      expect(body.changes.folders).toEqual([expect.objectContaining({ f: '__Tier2', titles: 1 })])
    })
  })

  it('takes the scheduled snapshot once per day after the snapshot hour', async () => {
    const { db } = setup()
    mocks.plexJson.mockImplementation(plexLibrary(item('1', 'Heat', 1995, 'P:\\Movies\\__Tier2\\Heat (1995)\\heat.mkv', 9_000)))
    const vault = createVaultRouter(db, { timeZone: TZ, snapshotHour: 23 })
    expect(vault.snapshotIfDue(DAY2)).toBeNull() // 06:00 is before 23:00
    const late = Date.UTC(2026, 10, 29, 4, 30) // 23:30 New York, Nov 28
    await vault.snapshotIfDue(late)
    expect(vault.snapshotIfDue(late + 60_000)).toBeNull()
  })
})
