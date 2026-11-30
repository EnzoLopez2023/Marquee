// Turn Plex library listings into one record per physical movie file.

export interface PlexFileRecord {
  pathKey: string
  filePath: string
  root: string
  topFolder: string
  folderName: string
  isLooseFile: boolean
  libraryTitles: string[]
  ratingKey: string
  mediaId: string | null
  guid: string | null
  title: string
  year: number | null
  titleKey: string
  fileSize: number
  resolution: string | null
  width: number | null
  height: number | null
  bitrateKbps: number | null
  durationMs: number | null
  videoCodec: string | null
  audioCodec: string | null
  audioChannels: number | null
  container: string | null
  contentRating: string | null
  summary: string | null
  rating: number | null
  studio: string | null
  tagline: string | null
  genres: string[]
  directors: string[]
  updatedAt: number | null
}

export const pathKeyOf = (filePath: string) => filePath.trim().replace(/\//g, '\\').toLowerCase()

/** "Avengers: Endgame" + 2019 -> "avengersendgame|2019". Stable across copies and folders. */
export function titleKeyOf(title: unknown, year: unknown) {
  const normalized = String(title || '')
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]/g, '')
  const numericYear = Number(year)
  return `${normalized}|${Number.isFinite(numericYear) && numericYear > 0 ? numericYear : ''}`
}

/** P:\Movies\_MCU\Ant-Man (2015)\file.mkv -> root Movies, top folder _MCU, folder Ant-Man (2015). */
export function splitLibraryPath(filePath: string) {
  // Plex reports very long paths with the Windows long-path prefix: \\?\P:\Movies\...
  const plainPath = filePath.replace(/^[\\/]{2}[?.][\\/]/, '')
  const segments = plainPath.split(/[\\/]+/).filter(Boolean)
  const fileName = segments[segments.length - 1] || filePath
  const drive = /^[a-z]:$/i.test(segments[0] || '') ? segments.shift()! : ''
  // Movies sitting straight on a drive (R:\Film (2020)\film.mkv) belong to the drive itself.
  // A yearless folder there is a library root holding loose files (P:\3D\film.mkv), not a movie.
  if (drive && (segments.length < 2 || (segments.length === 2 && /\b(19|20)\d{2}\b/.test(segments[0]!)))) {
    return { root: drive, topFolder: drive, folderName: segments.length === 2 ? segments[0]! : fileName, isLooseFile: segments.length < 2 }
  }
  const root = segments[0] || drive || ''
  const underRoot = segments.slice(1)
  if (root.toLowerCase() === 'movies' && underRoot.length >= 2) {
    const topFolder = underRoot[0]!
    const isLooseFile = underRoot.length === 2
    return { root, topFolder, folderName: isLooseFile ? fileName : underRoot[1]!, isLooseFile }
  }
  const isLooseFile = underRoot.length <= 1
  return { root, topFolder: root, folderName: isLooseFile ? fileName : underRoot[0]!, isLooseFile }
}

/** Library roots Marquee never tracks or reports on: the 3D and Sandbox folders. */
export const UNTRACKED_ROOTS = new Set(['3d', 'sandbox'])
export const isUntrackedPath = (filePath: string | null | undefined) =>
  !!filePath && UNTRACKED_ROOTS.has(splitLibraryPath(String(filePath)).root.toLowerCase())

const tags = (value: unknown) => Array.isArray(value)
  ? value.map((item: any) => String(item?.tag || '').trim()).filter(Boolean)
  : []
const numberOrNull = (value: unknown) => {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

export function collectPlexFiles(sectionResults: Array<{ section: any; metadata: any[] }>) {
  const files = new Map<string, PlexFileRecord>()
  for (const { section, metadata } of sectionResults) {
    for (const item of metadata) {
      if (!item?.title) continue
      for (const media of item.Media || []) {
        for (const part of media.Part || []) {
          if (!part?.file || isUntrackedPath(String(part.file))) continue
          const pathKey = pathKeyOf(String(part.file))
          const existing = files.get(pathKey)
          const libraryTitle = String(section?.title || '')
          if (existing) {
            if (libraryTitle && !existing.libraryTitles.includes(libraryTitle)) existing.libraryTitles.push(libraryTitle)
            continue
          }
          const location = splitLibraryPath(String(part.file))
          files.set(pathKey, {
            pathKey,
            filePath: String(part.file),
            ...location,
            libraryTitles: libraryTitle ? [libraryTitle] : [],
            ratingKey: String(item.ratingKey),
            mediaId: media.id == null ? null : String(media.id),
            guid: item.guid || null,
            title: String(item.title),
            year: numberOrNull(item.year),
            titleKey: titleKeyOf(item.title, item.year),
            fileSize: Number(part.size) || 0,
            resolution: media.videoResolution ? String(media.videoResolution) : null,
            width: numberOrNull(media.width),
            height: numberOrNull(media.height),
            bitrateKbps: numberOrNull(media.bitrate),
            durationMs: numberOrNull(media.duration ?? item.duration),
            videoCodec: media.videoCodec || null,
            audioCodec: media.audioCodec || null,
            audioChannels: numberOrNull(media.audioChannels),
            container: media.container || null,
            contentRating: item.contentRating || null,
            summary: item.summary || null,
            rating: numberOrNull(item.audienceRating ?? item.rating),
            studio: item.studio || null,
            tagline: item.tagline || null,
            genres: tags(item.Genre),
            directors: tags(item.Director),
            updatedAt: numberOrNull(item.updatedAt),
          })
        }
      }
    }
  }
  return [...files.values()]
}
