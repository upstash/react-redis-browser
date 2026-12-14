import type { DataType } from "@/types"
import { errors, type Redis, type Requester, type UpstashResponse } from "@upstash/redis"

export const DEFAULT_FOLDER_DELIMITER = ":"

export type FolderCount = {
  n: number
  /** The folder has at least `n` keys, the server stopped counting */
  atLeast: boolean
}

export type KeyListEntry =
  | { kind: "key"; key: string; type: DataType; score?: number }
  | { kind: "folder"; key: string; count: FolderCount }

/**
 * Escapes glob characters so a literal string can be used as a SCAN MATCH prefix.
 */
export const escapeGlob = (value: string) => value.replaceAll(/[*?[\\\]]/g, String.raw`\$&`)

/**
 * The SCAN MATCH pattern for a search inside a folder. `query` is the search box
 * pattern, which already ends with `*` unless the user typed their own glob.
 */
export const getFolderMatch = (folder: string, query: string) =>
  `${escapeGlob(folder)}${query || "*"}`

// Flat scans use the same literal backslash class as toKeySearchPattern, including
// on older servers. Grouped scans need escaped literals to find the whole prefix.
export const escapeFlatPrefix = (folder: string) =>
  escapeGlob(folder).replaceAll(String.raw`\\`, String.raw`[\\]`)

export const getFlatFolderMatch = (folder: string, query: string) =>
  escapeFlatPrefix(folder) + (query || "*")

/**
 * The server can group after a literal prefix, including escaped characters, but
 * stops at any character class. Even the literal backslash class `[\\]` must use
 * a flat scan or a delimiter after it can hide matching keys.
 */
export const isPrefixSearch = (query: string) =>
  query === "" || /^(?:[^*?[\\]|\\.)*\*$/s.test(query)

// Folder pages are kept this long, so going back to a folder does not scan it again
export const FOLDER_KEYS_STALE_TIME_MS = 30 * 1000

/**
 * The key list query for the folder view, or undefined for the flat list.
 *
 * A restored folder always scopes its scan while support is unknown. A glob
 * at the root needs no grouping or scope, so it can reuse the flat query.
 */
export const getFolderQuery = ({
  wantsFolders,
  supported,
  folder,
  delimiter,
  search,
}: {
  wantsFolders: boolean
  supported: boolean | undefined
  folder: string
  delimiter: string
  search: string
}) => {
  if (!wantsFolders || supported === false || (!folder && !isPrefixSearch(search))) return
  return { folder, delimiter }
}

/** Only the folder view keeps its pages, the flat list refetches as before. */
export const getKeysStaleTime = (folderQuery?: object) =>
  folderQuery ? FOLDER_KEYS_STALE_TIME_MS : 0

/**
 * Parses a WITHCOUNT count, which is exact like "5" or a lower bound like "10+".
 */
export const parseFolderCount = (value: unknown): FolderCount => {
  const text = String(value).trim()
  const atLeast = text.endsWith("+")
  const n = Number.parseInt(atLeast ? text.slice(0, -1) : text, 10)
  return { n: Number.isFinite(n) ? n : 0, atLeast }
}

/**
 * Parses the flat `[key, type, count, ...]` array that `SCAN ... DELIMITER d WITHCOUNT`
 * returns. Folders have the type "folder", everything else is a key.
 */
export const parseFolderScan = (values: unknown[]): KeyListEntry[] => {
  const entries: KeyListEntry[] = []

  for (let i = 0; i + 2 < values.length; i += 3) {
    const key = String(values[i])
    const type = String(values[i + 1])

    if (type === "folder") {
      entries.push({ kind: "folder", key, count: parseFolderCount(values[i + 2]) })
    } else {
      entries.push({ kind: "key", key, type: type as DataType })
    }
  }

  return entries
}

/**
 * Servers without folder support (open source Redis, older Upstash versions) reject
 * the DELIMITER option of SCAN with a syntax error. Only the message before the echoed
 * command is checked, since the command holds user data like folder names.
 */
export const isFolderScanUnsupported = (error: unknown) =>
  error instanceof Error && /\bsyntax error\b/i.test(error.message.split(", command was:")[0])

/**
 * Minimal shape of the redis client that `execFolderScan` needs. `client` is `protected`
 * in `@upstash/redis`, so it is not part of the public types.
 */
type RequesterRedis = { client: Requester }

/**
 * Runs a folder SCAN like `redis.exec`, but through the REST pipeline endpoint. A server
 * without folder support answers the single command endpoint with an HTTP 400, which
 * browsers log as a failed request, while the pipeline endpoint returns the error inside
 * a 200 response. Errors throw the same way as `redis.exec`.
 */
export const execFolderScan = async <TResult>(
  redis: Redis,
  command: [string, ...string[]]
): Promise<TResult> => {
  const { client } = redis as unknown as RequesterRedis
  const response = (await client.request({ path: ["pipeline"], body: [command] })) as unknown
  const { result, error } = (Array.isArray(response) ? response[0] : response) as UpstashResponse<
    TResult | undefined
  >

  if (error) throw new errors.UpstashError(`${error}, command was: ${JSON.stringify(command)}`)
  if (result === undefined) throw new TypeError("Request did not return a result")

  return result
}

/** The server marks lower bounds, including partial counts below its cap. */
export const formatFolderCount = ({ n, atLeast }: FolderCount) => `${n}${atLeast ? "+" : ""}`

export type FolderCrumb = {
  /** The segment name without the delimiter */
  name: string
  /** The full folder prefix up to and including this segment */
  folder: string
}

/**
 * Splits a folder prefix like `user:1:sessions:` into its path segments.
 */
export const getFolderCrumbs = (folder: string, delimiter: string): FolderCrumb[] => {
  if (!folder || !delimiter) return []

  const crumbs: FolderCrumb[] = []
  let start = 0

  while (start < folder.length) {
    const index = folder.indexOf(delimiter, start)
    const nameEnd = index === -1 ? folder.length : index
    const end = index === -1 ? folder.length : index + delimiter.length

    crumbs.push({ name: folder.slice(start, nameEnd), folder: folder.slice(0, end) })
    start = end
  }

  return crumbs
}

/**
 * Picks which parent crumbs to show when at most `max` fit. The first parent is kept
 * when there is room for it and the rest are folded into a menu, closest parents last.
 */
export const collapseCrumbs = (
  parents: FolderCrumb[],
  max: number
): { visible: (FolderCrumb | "hidden")[]; hidden: FolderCrumb[] } => {
  if (parents.length <= max) return { visible: parents, hidden: [] }
  if (max <= 0) return { visible: ["hidden"], hidden: parents }

  const tail = max === 1 ? parents.slice(-1) : parents.slice(-(max - 1))
  const head = max === 1 ? [] : parents.slice(0, 1)
  return {
    visible: [...head, "hidden", ...tail],
    hidden: parents.slice(head.length, parents.length - tail.length),
  }
}

/** The folder one level above, or "" for the root. */
export const getParentFolder = (folder: string, delimiter: string) =>
  getFolderCrumbs(folder, delimiter).at(-2)?.folder ?? ""

/**
 * Splits a list entry into the name shown relative to the open folder. `path` holds
 * any leading segments, for example `1:` in a glob result like `1:items`.
 */
export const getEntryLabel = (
  entry: KeyListEntry,
  folder: string,
  delimiter: string
): { path: string; name: string } => {
  let relative = entry.key.startsWith(folder) ? entry.key.slice(folder.length) : entry.key

  if (entry.kind === "folder" && delimiter && relative.endsWith(delimiter)) {
    relative = relative.slice(0, -delimiter.length)
  }

  const index = delimiter ? relative.lastIndexOf(delimiter) : -1
  if (index === -1) return { path: "", name: relative }

  const nameStart = index + delimiter.length
  return { path: relative.slice(0, nameStart), name: relative.slice(nameStart) }
}
