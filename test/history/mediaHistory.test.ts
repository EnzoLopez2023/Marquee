import { afterEach, describe, expect, it } from 'vitest'
import { createMediaHistory } from '../../server/domain/history/mediaHistory.js'
import { collectPlexFiles, splitLibraryPath, titleKeyOf } from '../../server/domain/history/plexFiles.js'
import { buildVaultRows } from '../../server/routes/vault.js'
import { temporaryDatabase } from '../helpers.js'

const item = (ratingKey: string, title: string, year: number, file: string, size: number, guid = `plex://movie/${title}`) => ({
  ratingKey, guid, title, year, duration: 7_200_000,
  Media: [{ id: `m${ratingKey}`, videoResolution: '1080', duration: 7_200_000, Part: [{ id: `p${ratingKey}`, file, size }] }],
})
const filesFrom = (...items: any[]) => collectPlexFiles([{ section: { key: '1', title: 'Movies' }, metadata: items }])

const handles: Array<ReturnType<typeof temporaryDatabase>> = []
const setup = () => {
  const handle = temporaryDatabase()
  handles.push(handle)
  return { db: handle.db, history: createMediaHistory(handle.db) }
}
afterEach(() => { while (handles.length) handles.pop()!.cleanup() })

const events = (db: any) => db.prepare('SELECT event, source, file_path, previous_path, detail FROM media_file_events ORDER BY id').all()

describe('file paths', () => {
  it('splits library paths into root, folder and movie folder', () => {
    expect(splitLibraryPath('P:\\Movies\\_MCU\\Ant-Man (2015)\\Ant-Man.mkv'))
      .toEqual({ root: 'Movies', topFolder: '_MCU', folderName: 'Ant-Man (2015)', isLooseFile: false })
    expect(splitLibraryPath('P:\\Movies\\__Main\\Loose (2020).mkv'))
      .toMatchObject({ topFolder: '__Main', folderName: 'Loose (2020).mkv', isLooseFile: true })
    expect(splitLibraryPath('P:\\4K\\Dune (2021) (2160p)\\Dune.mkv')).toMatchObject({ root: '4K', folderName: 'Dune (2021) (2160p)' })
    expect(splitLibraryPath('R:\\Emma. (2020)\\Emma. (2020).mkv')).toMatchObject({ root: 'R:', topFolder: 'R:', folderName: 'Emma. (2020)' })
    // Loose files straight in a library root are their own movies, not one folder named after the root.
    expect(splitLibraryPath('P:\\4K\\By.Any.Means.2026.2160p.mkv'))
      .toEqual({ root: '4K', topFolder: '4K', folderName: 'By.Any.Means.2026.2160p.mkv', isLooseFile: true })
  })

  it('gives each loose file in a library root its own Vault row', () => {
    const loose = (key: string, title: string, file: string, size: number) => ({ ratingKey: key, title, year: 2026,
      Media: [{ id: `m${key}`, videoResolution: '4k', Part: [{ id: `p${key}`, file, size }] }] })
    const files = collectPlexFiles([{ section: { key: '9', title: '4K' }, metadata: [
      loose('1', 'By Any Means', 'P:\\4K\\By.Any.Means.2026.2160p.mkv', 11_000),
      loose('2', 'Resident Evil', 'P:\\4K\\Resident.Evil.2026.2160p.mkv', 10_000),
    ] }])
    const { k4 } = buildVaultRows(files, new Map())
    expect(k4.map((row) => [row.t, row.f, row.b])).toEqual(expect.arrayContaining([
      ['By Any Means', '4K', 11_000], ['Resident Evil', '4K', 10_000]]))
    expect(k4).toHaveLength(2)
  })

  it('leaves the 3D and Sandbox folders out entirely', () => {
    const one = (key: string, file: string) => ({ ratingKey: key, title: `T${key}`, year: 2019,
      Media: [{ id: `m${key}`, Part: [{ id: `p${key}`, file, size: 1 }] }] })
    const files = collectPlexFiles([{ section: { key: '1', title: 'Movies' }, metadata: [
      one('1', 'P:\\3D\\Blade.Runner.2049.2017.3D.mkv'),
      one('2', 'P:\\3D\\Aladdin 3D (2019) (1080p) (PG)\\aladdin.mkv'),
      one('3', 'P:\\Sandbox\\Test (2020)\\test.mkv'),
      one('4', 'P:\\Movies\\__Tier1\\Drive (2011)\\drive.mkv'),
    ] }])
    expect(files.map((file) => file.filePath)).toEqual(['P:\\Movies\\__Tier1\\Drive (2011)\\drive.mkv'])
  })

  it('reads Windows long-path prefixed files like normal paths', () => {
    expect(splitLibraryPath('\\\\?\\P:\\Movies\\_Nino\'s Favorites\\The Dark Knight Rises (2012) (1080p)\\tdkr.mkv'))
      .toEqual({ root: 'Movies', topFolder: '_Nino\'s Favorites', folderName: 'The Dark Knight Rises (2012) (1080p)', isLooseFile: false })  })

  it('gives each long-path movie its own Vault row', () => {
    const files = filesFrom(
      item('1', 'The Dark Knight Rises', 2012, '\\\\?\\P:\\Movies\\_Nino\'s Favorites\\The Dark Knight Rises (2012) (1080p)\\a.mkv', 17_000),
      item('2', 'Heat', 1995, '\\\\?\\P:\\Movies\\_Tier1\\Heat (1995) (1080p)\\b.mkv', 9_000),
    )
    const { movies } = buildVaultRows(files, new Map())
    expect(movies).toHaveLength(2)
    expect(movies.find((row: any) => row.t === 'Heat')).toMatchObject({ f: '_Tier1', b: 9_000, vc: 1 })
  })

  it('builds stable title keys', () => {
    expect(titleKeyOf('The Crow', 1994)).toBe(titleKeyOf('crow', '1994'))
    expect(titleKeyOf('Avengers: Endgame', 2019)).toBe('avengersendgame|2019')
  })
})

describe('media history', () => {
  it('records a first scan, then moves, removals and returns', () => {
    const { db, history } = setup()
    const endgame = item('1', 'Avengers: Endgame', 2019, 'P:\\Movies\\__Main\\Avengers Endgame (2019)\\a.mkv', 9_000)
    const crow = item('2', 'The Crow', 1994, 'P:\\Movies\\__Main\\The Crow (1994)\\c.mkv', 5_000)
    expect(history.recordSnapshot(filesFrom(endgame, crow), { now: 1_000 })).toMatchObject({ added: 2, status: 'success' })
    expect(events(db).every((row: any) => row.detail === 'first history scan')).toBe(true)

    const moved = item('1', 'Avengers: Endgame', 2019, 'P:\\Movies\\_MCU\\Avengers Endgame (2019)\\a.mkv', 9_000)
    expect(history.recordSnapshot(filesFrom(moved, crow), { now: 2_000 })).toMatchObject({ moved: 1, added: 0, removed: 0 })
    expect(events(db).at(-1)).toMatchObject({
      event: 'moved',
      previous_path: 'P:\\Movies\\__Main\\Avengers Endgame (2019)\\a.mkv',
      file_path: 'P:\\Movies\\_MCU\\Avengers Endgame (2019)\\a.mkv',
    })

    expect(history.recordSnapshot(filesFrom(moved), { now: 3_000 })).toMatchObject({ removed: 1 })
    expect(history.missingTitles().map((row: any) => row.title)).toEqual(['The Crow'])

    expect(history.recordSnapshot(filesFrom(moved, crow), { now: 4_000 })).toMatchObject({ returned: 1 })
    expect(history.missingTitles()).toEqual([])
  })

  it('never marks files gone from a partial or suspiciously small scan', () => {
    const { db, history } = setup()
    const many = Array.from({ length: 10 }, (_, index) =>
      item(String(index + 1), `Movie ${index}`, 2000 + index, `P:\\Movies\\_Tier1\\Movie ${index}\\m.mkv`, 1_000 + index))
    history.recordSnapshot(filesFrom(...many), { now: 1 })

    expect(history.recordSnapshot(filesFrom(...many.slice(0, 9)), { now: 2, complete: false }))
      .toMatchObject({ removed: 0, status: 'skipped' })
    expect(history.recordSnapshot(filesFrom(...many.slice(0, 3)), { now: 3 }))
      .toMatchObject({ removed: 0, status: 'skipped' })
    expect((db.prepare(`SELECT COUNT(*) AS n FROM media_files WHERE status = 'gone'`).get() as any).n).toBe(0)
  })

  it('copies Marquee duplicate deletes into the trail exactly once', () => {
    const { db, history } = setup()
    db.prepare(`
      INSERT INTO plex_action_log (correlation_id, ts, action, status, title, year, file_path, file_size, kept_file_path)
      VALUES ('c-1', 1748200000000, 'delete', 'success', 'Avengers: Endgame', 2019,
              'P:\\Movies\\_Archive Movies\\Avengers Endgame (2019)\\a.mkv', 3000, 'P:\\Movies\\_MCU\\Avengers Endgame (2019)\\b.mkv')
    `).run()
    history.recordSnapshot([], { now: 5 })
    history.recordSnapshot([], { now: 6 })
    const deleted = events(db).filter((row: any) => row.event === 'deleted')
    expect(deleted).toHaveLength(1)
    expect(JSON.parse(deleted[0].detail).keptFilePath).toContain('_MCU')
    expect(history.missingTitles().map((row: any) => row.title)).toEqual(['Avengers: Endgame'])
  })
})

describe('missing titles', () => {
  it('lists a movie deleted from Movies even when a 4K copy remains, in the folder from the delete log', () => {
    const { db, history } = setup()
    db.prepare(`
      INSERT INTO plex_action_log (correlation_id, ts, action, status, title, year, file_path, file_size)
      VALUES ('c-2', 1748200000000, 'delete', 'success', 'Solo: A Star Wars Story', 2018,
              '\\\\?\\P:\\Movies\\_StarWars\\Solo (2018)\\solo.mkv', 4000)
    `).run()
    history.recordSnapshot(filesFrom(item('9', 'Solo: A Star Wars Story', 2018, 'P:\\4K\\Solo (2018) (2160p)\\solo.mkv', 50_000)), { now: 5 })
    const missing = history.missingTitles()
    expect(missing.map((row: any) => row.title)).toEqual(['Solo: A Star Wars Story'])
    expect(missing[0].last.top_folder).toBe('_StarWars')
  })

  it('does not list a movie that has only ever been in 4K', () => {
    const { history } = setup()
    history.recordSnapshot(filesFrom(item('1', 'King Kong', 2005, 'P:\\4K\\King Kong (2005)\\kk.mkv', 80_000)), { now: 1 })
    expect(history.missingTitles()).toEqual([])
  })
})

describe('vault rows', () => {
  it('drops the country prefix Plex puts on non-US ratings', () => {
    const plexItem = { ...item('1', 'Locke', 2013, 'P:\\Movies\\__Tier2\\Locke (2013)\\l.mkv', 5_000), contentRating: 'gb/15' }
    expect(buildVaultRows(filesFrom(plexItem), new Map()).movies[0].m).toBe('15')
  })

  it('puts P:\\4K files in the 4K list and keeps the real path', () => {
    const files = filesFrom(
      item('1', 'Dune', 2021, 'P:\\4K\\Dune (2021) (2160p)\\Dune.mkv', 50_000),
      item('2', 'Dune', 2021, 'P:\\Movies\\_Tier1\\Dune (2021) (1080p)\\Dune.mkv', 10_000),
    )
    const { movies, k4 } = buildVaultRows(files, new Map())
    expect(k4).toHaveLength(1)
    expect(movies[0]).toMatchObject({ f: '_Tier1', n: 'Dune (2021) (1080p)', vc: 1, path: 'P:\\Movies\\_Tier1\\Dune (2021) (1080p)\\Dune.mkv' })
  })
})
