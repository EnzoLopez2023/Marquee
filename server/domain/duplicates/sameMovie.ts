// Same-movie check for duplicate deletes.
//
// Plex groups copies by its metadata match. When Plex mis-matches a file
// (Hellraiser: Hellseeker filed under Hellraiser 1987, Bad Grandpa's entry
// pointing at a Sucker Punch file), two different movies look like duplicates.
// This check reads what the files themselves say - the title and year in the
// folder or file name, and the running time - and refuses to treat copies as
// the same movie when those clearly disagree.

export interface CopyIdentityInput {
  filePath?: string | null
  durationMs?: number | null
}

export interface ParsedFileTitle {
  title: string
  tokens: string[]
  year: number | null
}

export type SameMovieVerdict = 'match' | 'mismatch' | 'unknown'

export interface SameMovieResult {
  verdict: SameMovieVerdict
  reasons: string[]
  target: ParsedFileTitle | null
  keeper: ParsedFileTitle | null
}

const STOPWORDS = new Set(['the', 'a', 'an', 'and', 'of', 'part'])
const RELEASE_NOISE = /\b(2160p|1080p|1080i|720p|576p|480p|4k|uhd|hdr10?\+?|hdr|dv|dovi|sdr|bluray|blu-ray|bdrip|brrip|remux|web-?dl|webrip|web|hdtv|dvdrip|x26[45]|h\.?26[45]|hevc|avc|xvid|10bit|8bit|aac|ac3|eac3|ddp?5\.1|dd5\.1|dts(-hd)?|truehd|atmos|ma|7\.1|5\.1|proper|repack|extended|unrated|remastered|imax|3d|half-ou|half-sbs|yts(\.\w+)?|rarbg|amzn|nf|hmax|dsnp|dual|multi|subs?)\b/gi
const RATING_TAGS = /\((?:g|pg|pg-13|r|nc-17|nr|tv-ma|tv-14|not rated|\d+\s*min|\d{3,4}p|)\)/gi

const SAME_TITLE_THRESHOLD = 0.6
const DURATION_GAP_RATIO = 0.2
const DURATION_GAP_MIN_MS = 12 * 60_000

function basename(path: string) {
  const parts = path.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] || ''
}

function parentName(path: string) {
  const parts = path.split(/[\\/]+/).filter(Boolean)
  return parts.length >= 2 ? parts[parts.length - 2]! : ''
}

/** Pull "Title" and "Year" out of a folder or file name such as
 * "Avengers.Endgame.2019.1080p.BluRay.mkv" or "Hellraiser (1987) (1080p) (R)". */
export function parseFileTitle(name: string): ParsedFileTitle | null {
  let text = String(name || '')
    .replace(/\.(mkv|mp4|avi|m4v|mov|wmv|ts|m2ts|mpg|mpeg|iso|webm)$/i, '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(RATING_TAGS, ' ')
    .replace(/\(\d\)\s*$/, ' ')
  // "(2020)" wins; otherwise the last standalone year, so "Wonder.Woman.1984.2020" and
  // "2012.2009.1080p" both resolve to the release year rather than a number in the title.
  const parenYear = /\(((?:19|20)\d{2})\)/.exec(text)
  const bareYears = [...text.matchAll(/(?:^|[\s.\-_])((?:19|20)\d{2})(?=$|[\s.\-_])/g)]
    .filter((match) => (match.index ?? 0) > 0)
  const yearMatch = parenYear ?? bareYears[bareYears.length - 1] ?? null
  let year: number | null = null
  if (yearMatch && (yearMatch.index ?? 0) > 0) {
    year = Number(yearMatch[1])
    text = text.slice(0, yearMatch.index)
  }
  text = text
    .replace(/[._]/g, ' ')
    .replace(RELEASE_NOISE, ' ')
    .replace(/[^a-z0-9\s'&-]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const tokens = text
    .toLowerCase()
    .replace(/&/g, ' and ')
    .split(/[\s'-]+/)
    .filter((token) => token && !STOPWORDS.has(token))
  if (!tokens.length) return null
  return { title: text, tokens, year }
}

/** Best guess from a full path: prefer whichever of folder/file carries a year. */
export function parsePathTitle(filePath: string | null | undefined): ParsedFileTitle | null {
  if (!filePath) return null
  const fromFile = parseFileTitle(basename(filePath))
  const fromFolder = parseFileTitle(parentName(filePath))
  if (fromFolder?.year && !fromFile?.year) return fromFolder
  if (fromFile?.year) return fromFile
  return fromFolder || fromFile
}

function tokenSimilarity(left: string[], right: string[]) {
  const a = new Set(left)
  const b = new Set(right)
  let shared = 0
  for (const token of a) if (b.has(token)) shared++
  const union = a.size + b.size - shared
  return union ? shared / union : 0
}

/** Decide whether two copies are the same movie from file names and running time. */
export function assessSameMovie(target: CopyIdentityInput, keeper: CopyIdentityInput): SameMovieResult {
  const targetTitle = parsePathTitle(target.filePath)
  const keeperTitle = parsePathTitle(keeper.filePath)
  const reasons: string[] = []
  let mismatch = false
  let compared = false

  if (targetTitle?.year && keeperTitle?.year) {
    compared = true
    if (Math.abs(targetTitle.year - keeperTitle.year) > 1) {
      mismatch = true
      reasons.push(`File names give different years: ${targetTitle.year} vs ${keeperTitle.year}`)
    }
  }
  // Only compare titles when the names look like movie names (they carry a year);
  // bare file names such as "movie.mkv" or "cd1.mkv" say nothing about the movie.
  if (targetTitle?.year && keeperTitle?.year) {
    compared = true
    const similarity = tokenSimilarity(targetTitle.tokens, keeperTitle.tokens)
    if (similarity < SAME_TITLE_THRESHOLD) {
      mismatch = true
      reasons.push(
        `File names look like different movies: "${targetTitle.title}" vs "${keeperTitle.title}" (${Math.round(similarity * 100)}% title match)`,
      )
    }
  }
  const targetDuration = Number(target.durationMs) || 0
  const keeperDuration = Number(keeper.durationMs) || 0
  if (targetDuration > 0 && keeperDuration > 0) {
    compared = true
    const gap = Math.abs(targetDuration - keeperDuration)
    const shorterShare = Math.min(targetDuration, keeperDuration) / Math.max(targetDuration, keeperDuration)
    // Under 30% is a sample/trailer, which grouping already handles; that is not a different movie.
    if (gap > DURATION_GAP_MIN_MS && 1 - shorterShare > DURATION_GAP_RATIO && shorterShare >= 0.3) {
      mismatch = true
      reasons.push(
        `Running times differ by ${Math.round(gap / 60_000)} minutes (${Math.round(targetDuration / 60_000)} vs ${Math.round(keeperDuration / 60_000)})`,
      )
    }
  }

  return {
    verdict: mismatch ? 'mismatch' : compared ? 'match' : 'unknown',
    reasons,
    target: targetTitle,
    keeper: keeperTitle,
  }
}
