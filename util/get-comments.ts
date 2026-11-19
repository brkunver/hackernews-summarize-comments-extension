import {
  DEFAULT_MAX_COMMENTS,
  DEFAULT_MAX_COMMENT_DEPTH,
  DEFAULT_RANDOM_COMMENT_SELECTION,
  MAX_COMMENT_DEPTH_LIMIT,
  maxCommentDepthStore,
  maxCommentsStore,
  randomCommentSelectionStore,
} from "./storage"

interface ParsedComment {
  index: number
  text: string
  depth: number
}

function normalizeMaxComments(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_MAX_COMMENTS
  }

  return Math.floor(value)
}

function normalizeMaxDepth(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_MAX_COMMENT_DEPTH
  }

  const floored = Math.floor(value)

  if (floored <= 0) {
    return floored === 0 ? 0 : -1
  }

  return Math.min(floored, MAX_COMMENT_DEPTH_LIMIT)
}

function getIndentLevel(indentEl: HTMLElement | null): number {
  const indent = Number.parseInt(indentEl?.getAttribute("indent") || "0", 10)

  if (!Number.isFinite(indent) || indent < 0) {
    return 0
  }

  return Math.min(indent, 20)
}

function getCommentAuthor(row: HTMLElement): string {
  const authorEl =
    row.querySelector<HTMLElement>(".comhead a[href*='user?id=']") ?? row.querySelector<HTMLElement>(".hnuser")

  return authorEl?.innerText.trim() ?? ""
}

function sampleRandomIndices(total: number, count: number): Set<number> {
  const indices = Array.from({ length: total }, (_, index) => index)

  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const current = indices[i]
    const other = indices[j]

    if (current !== undefined && other !== undefined) {
      indices[i] = other
      indices[j] = current
    }
  }

  return new Set(indices.slice(0, count))
}

export interface HNStoryContext {
  title: string
  url: string
}

export function isHackerNewsSubmissionUrl(url: string): boolean {
  return url.includes("news.ycombinator.com/item?id=")
}

export function getHNStoryContext(): HNStoryContext {
  const titleLink = document.querySelector<HTMLElement>(".titleline > a")

  if (!titleLink) {
    return { title: "", url: "" }
  }

  const title = titleLink.innerText.trim()
  const rawHref = titleLink.getAttribute("href")?.trim() ?? ""
  let url = rawHref

  if (rawHref !== "") {
    try {
      url = new URL(rawHref, location.href).href
    } catch {
      url = rawHref
    }
  }

  return { title, url }
}

export type CommentStatistics = {
  total: number
  characters: number
  words: number
  byDepth: { depth: number; count: number }[]
}

export async function getHNCommentsForLLM(previewOnly = false) {
  const commentRows = Array.from(document.querySelectorAll<HTMLElement>(".comtr"))

  if (commentRows.length === 0) {
    throw new Error("No Hacker News comments were found on this submission page.")
  }

  const [configuredMaxComments, configuredMaxDepth, randomSelection] = await Promise.all([
    maxCommentsStore.getValue(),
    maxCommentDepthStore.getValue(),
    randomCommentSelectionStore.getValue(),
  ])
  const maxComments = previewOnly ? 100 : normalizeMaxComments(configuredMaxComments)
  const maxDepth = normalizeMaxDepth(configuredMaxDepth)
  const useRandomSelection = previewOnly || (randomSelection ?? DEFAULT_RANDOM_COMMENT_SELECTION)
  const hasDepthLimit = maxDepth > 0

  const parsedComments: ParsedComment[] = []
  let skippedForDepth = 0
  let unreadableComments = 0

  commentRows.forEach((row, index) => {
    const textEl = row.querySelector<HTMLElement>(".commtext")
    const indentEl = row.querySelector<HTMLElement>(".ind")

    if (!textEl) {
      return
    }

    const text = textEl.innerText.trim()

    if (text === "") {
      return
    }

    const indentLevel = getIndentLevel(indentEl)
    const depth = indentLevel + 1

    if (hasDepthLimit && depth > maxDepth) {
      skippedForDepth++
      return
    }

    const author = getCommentAuthor(row)

    if (author === "") {
      unreadableComments++
      return
    }

    const indentPrefix = "  ".repeat(indentLevel)

    parsedComments.push({
      index,
      text: `${indentPrefix}[${author}]: ${text}`,
      depth,
    })
  })

  if (parsedComments.length === 0) {
    if (hasDepthLimit && skippedForDepth > 0 && unreadableComments === 0) {
      throw new Error("Comments were found, but none matched the configured maximum depth.")
    }

    throw new Error("Comments were found, but none contained readable text.")
  }

  const hasLimit = maxComments > 0
  let selectedComments = parsedComments
  let selectionNote = ""

  if (hasLimit && parsedComments.length > maxComments) {
    if (useRandomSelection) {
      const selectedIndices = sampleRandomIndices(parsedComments.length, maxComments)
      selectedComments = parsedComments
        .filter((_, position) => selectedIndices.has(position))
        .sort((a, b) => a.index - b.index)
      selectionNote = `[Note: Showing ${selectedComments.length} randomly selected comments out of ${parsedComments.length} depth-filtered comments (${commentRows.length} total on page) for processing]`
    } else {
      selectedComments = parsedComments.slice(0, maxComments)
      selectionNote = `[Note: Showing first ${selectedComments.length} comments out of ${parsedComments.length} depth-filtered comments (${commentRows.length} total on page) for processing]`
    }
  } else if (hasDepthLimit && parsedComments.length < commentRows.length) {
    selectionNote = `[Note: Showing ${parsedComments.length} comments within depth ${maxDepth} out of ${commentRows.length} total comments on page]`
  }

  let combinedString = `Comments :\n\n${selectedComments.map(comment => comment.text).join("\n\n")}`

  if (selectionNote !== "") {
    combinedString += `\n\n${selectionNote}`
  }

  const depthCounts = new Map<number, number>()
  for (const comment of selectedComments) {
    const depth = comment.depth - 1
    depthCounts.set(depth, (depthCounts.get(depth) ?? 0) + 1)
  }
  const statistics: CommentStatistics = {
    total: selectedComments.length,
    characters: combinedString.length,
    words: selectedComments.reduce(
      (count, comment) => count + (comment.text.replace(/^\s*\[[^\]]*\]: /, "").match(/\S+/g)?.length ?? 0),
      0,
    ),
    byDepth: Array.from(depthCounts, ([depth, count]) => ({ depth, count })).sort((a, b) => a.depth - b.depth),
  }
  return { comments: combinedString, statistics }
}
