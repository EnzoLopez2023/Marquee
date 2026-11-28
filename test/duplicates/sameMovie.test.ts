import { describe, expect, it } from 'vitest'
import { assessSameMovie, parseFileTitle } from '../../server/domain/duplicates/sameMovie.js'
import { groupDuplicates } from '../../server/domain/duplicates/grouping.js'

const minutes = (value: number) => value * 60_000

describe('same-movie check', () => {
  it('parses Plex-style and release-style names', () => {
    expect(parseFileTitle('Hellraiser Hellseeker (2002) (1080p) (R)')).toMatchObject({ year: 2002, tokens: ['hellraiser', 'hellseeker'] })
    expect(parseFileTitle('Avengers.Endgame.2019.1080p.BluRay.DDP5.1.x265.10bit-GalaxyRG265[TGx].mkv'))
      .toMatchObject({ year: 2019, tokens: ['avengers', 'endgame'] })
    expect(parseFileTitle('Wonder Woman 1984 (2020) (1080p) (PG-13)')).toMatchObject({ year: 2020 })
  })

  it('flags a sequel filed under the original (Hellraiser: Hellseeker vs Hellraiser 1987)', () => {
    const result = assessSameMovie(
      { filePath: 'P:\\Movies\\_Halloween\\Hellraiser Hellseeker (2002) (1080p) (R)\\Hellraiser Hellseeker (2002) (R) (1080p).mkv', durationMs: minutes(89) },
      { filePath: 'P:\\Movies\\_Halloween\\Hellraiser (1987) (1080p) (R)\\Hellraiser (1987) (R) (1080p).mkv', durationMs: minutes(94) },
    )
    expect(result.verdict).toBe('mismatch')
    expect(result.reasons.join(' ')).toContain('2002 vs 1987')
  })

  it('flags an unrelated movie behind the same Plex match (Bad Grandpa vs Sucker Punch)', () => {
    const result = assessSameMovie(
      { filePath: 'R:\\Jackass Presents Bad Grandpa (2013) (92 min)\\Jackass Presents Bad Grandpa (2013).mkv', durationMs: minutes(92) },
      { filePath: 'O:\\Sucker Punch (2011)\\Sucker Punch (2011).mkv', durationMs: minutes(110) },
    )
    expect(result.verdict).toBe('mismatch')
  })

  it('accepts a release-named copy and a Plex-named copy of the same movie', () => {
    const result = assessSameMovie(
      { filePath: 'P:\\Movies\\_Archive Movies\\Avengers Endgame (2019)\\Avengers.Endgame.2019.1080p.BluRay.DDP5.1.x265.10bit-GalaxyRG265[TGx].mkv', durationMs: minutes(181) },
      { filePath: 'P:\\Movies\\_MCU\\Avengers Endgame (2019) (1080p) (PG-13)\\Avengers Endgame (2019) (PG-13) (1080p).mkv', durationMs: minutes(181) },
    )
    expect(result.verdict).toBe('match')
  })

  it('accepts an extended cut with a modestly longer running time', () => {
    const result = assessSameMovie(
      { filePath: '/movies/The Hobbit The Battle of the Five Armies (2014)/The Hobbit The Battle of the Five Armies (2014) Extended.mkv', durationMs: minutes(164) },
      { filePath: '/movies/The Hobbit The Battle of the Five Armies (2014) (1080p)/The Hobbit The Battle of the Five Armies (2014).mkv', durationMs: minutes(144) },
    )
    expect(result.verdict).toBe('match')
  })

  it('does not treat a sample or trailer as a different movie', () => {
    const result = assessSameMovie(
      { filePath: '/movies/Movie (2020)/Movie (2020) sample.mkv', durationMs: minutes(2) },
      { filePath: '/movies/Movie (2020)/Movie (2020).mkv', durationMs: minutes(120) },
    )
    expect(result.verdict).not.toBe('mismatch')
  })

  it('stays unknown when the paths carry no title information', () => {
    expect(assessSameMovie({ filePath: '/delete.mkv' }, { filePath: '/keep.mkv' }).verdict).not.toBe('mismatch')
  })

  it('makes grouping require manual review instead of picking a delete target', () => {
    const plexItem = (ratingKey: string, file: string, duration: number) => ({
      ratingKey,
      guid: 'plex://movie/hellraiser',
      title: 'Hellraiser',
      year: 1987,
      duration,
      Media: [{ id: `m${ratingKey}`, videoResolution: '1080', bitrate: Number(ratingKey) * 4_000, duration,
        Part: [{ id: `p${ratingKey}`, file, size: 1_000 * Number(ratingKey) }] }],
    })
    const result = groupDuplicates([{ section: { key: '1', title: 'Halloween' }, metadata: [
      plexItem('2', 'P:\\Movies\\_Halloween\\Hellraiser (1987) (1080p) (R)\\Hellraiser (1987) (R) (1080p).mkv', minutes(94)),
      plexItem('1', 'P:\\Movies\\_Halloween\\Hellraiser Hellseeker (2002) (1080p) (R)\\Hellraiser Hellseeker (2002) (R) (1080p).mkv', minutes(89)),
    ] }])
    const group = result.groups[0]
    expect(group.manualReviewRequired).toBe(true)
    expect(group.identityWarnings.length).toBeGreaterThan(0)
    expect(group.copies.some((copy: any) => copy.isDeleteTarget)).toBe(false)
    expect(group.potentialSavingsBytes).toBe(0)
  })
})
