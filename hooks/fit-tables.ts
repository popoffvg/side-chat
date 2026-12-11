// The engine's Markdown sizes a table to the whole terminal, not to the pane, so in a docked pane a wide table
// wraps and its borders break. `fitTables` draws such tables as text lines that fit the pane; the rest stays markdown.

// A piece of an answer: markdown for the engine's renderer, or a table drawn as lines (`head` is drawn bold).
export type AnswerPart = { markdown: string } | { top: string; head: string; body: string }

type Cell = { words: string[]; widths: number[]; width: number }
type Line = { text: string; width: number }

// Below this many columns per cell, a table becomes a list.
const MIN_COLUMN = 8
// Fitted answers by text: the pane redraws often and an answer's text does not change.
const cache = new Map<string, { columns: number; parts: AnswerPart[] }>()
const CACHE_LIMIT = 64

const HAS_DELIMITER = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*\|/m
const DELIMITER = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/
const FENCE = /^ {0,3}(```|~~~)/
const INLINE = /`([^`]+)`|\[([^\]]*)\]\([^)]*\)|(\*\*|~~)(.+?)\3/g
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/
// A grapheme drawn 2 columns wide: an emoji, or East Asian wide or fullwidth text.
const WIDE = /[\p{Emoji_Presentation}\u{fe0f}\u{1100}-\u{115f}\u{2e80}-\u{303e}\u{3041}-\u{a4cf}\u{ac00}-\u{d7a3}\u{f900}-\u{faff}\u{fe30}-\u{fe4f}\u{ff00}-\u{ff60}\u{ffe0}-\u{ffe6}\u{20000}-\u{3fffd}]/u
// A grapheme drawn 0 columns wide: only combining marks and format characters.
const ZERO_WIDTH = /^[\p{Mn}\p{Me}\p{Cf}]+$/u
const graphemes = new Intl.Segmenter()

// Splits `text` into markdown and the tables wider than `columns`, each drawn to fit `columns`.
export const fitTables = (text: string, columns: number): AnswerPart[] => {
  if (!HAS_DELIMITER.test(text)) return [{ markdown: text }]
  const hit = cache.get(text)
  if (hit?.columns === columns) return hit.parts
  if (cache.size >= CACHE_LIMIT) cache.clear()
  const parts = split(text, columns)
  cache.set(text, { columns, parts })

  return parts
}

const split = (text: string, columns: number): AnswerPart[] => {
  const lines = text.split('\n')
  const parts: AnswerPart[] = []
  let prose: string[] = []
  let inFence = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (FENCE.test(line)) inFence = !inFence
    const header = inFence || !line.includes('|') ? undefined : headerOf(line, lines[i + 1])
    if (header === undefined) {
      prose.push(line)
      continue
    }
    const start = i
    const rows: string[][] = []
    for (i += 2; i < lines.length && lines[i]!.includes('|'); i++) rows.push(cellsOf(lines[i]!))
    const table = drawTable(header, rows, columns)
    if (table === undefined) prose.push(...lines.slice(start, i))
    else if ('markdown' in table) prose.push(table.markdown)
    else {
      flush(parts, prose)
      prose = []
      parts.push(table)
    }
    i--
  }
  flush(parts, prose)

  return parts
}

const flush = (parts: AnswerPart[], prose: string[]): void => {
  const markdown = prose.join('\n').replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, '')
  if (markdown !== '') parts.push({ markdown })
}

// The cells of a table's header line, when `next` is a delimiter line with as many cells.
const headerOf = (line: string, next: string | undefined): string[] | undefined => {
  if (next === undefined || !next.includes('|') || !DELIMITER.test(next)) return undefined
  const cells = cellsOf(line)

  return cells.length === cellsOf(next).length ? cells : undefined
}

const cellsOf = (line: string): string[] => {
  let row = line.trim().replace(/\\\|/g, '\u0000')
  if (row.startsWith('|')) row = row.slice(1)
  if (row.endsWith('|')) row = row.slice(0, -1)

  return row.split('|').map(cell => cell.replace(/\u0000/g, '|').trim())
}

// The table drawn to fit `columns`; undefined when it fits as written, a list when its cells can't fit.
const drawTable = (header: string[], rows: string[][], columns: number): AnswerPart | undefined => {
  const head = header.map(toCell)
  const body = rows.map(row => header.map((_, k) => toCell(row[k] ?? '')))
  const all = [head, ...body]
  const room = columns - 3 * header.length - 1
  const natural = head.map((_, k) => Math.max(1, ...all.map(row => row[k]!.width)))
  if (sum(natural) <= room) return undefined
  const cap = Math.floor(room / header.length)
  if (cap < MIN_COLUMN) return { markdown: asList(header, rows) }
  const least = head.map((_, k) => Math.min(cap, Math.max(1, ...all.map(row => Math.max(0, ...row[k]!.widths)))))
  const widths = share(natural, least, room)

  const rule = (left: string, middle: string, right: string): string => left + widths.map(width => '─'.repeat(width + 2)).join(middle) + right
  const draw = (row: Cell[]): string => {
    const wrapped = row.map((cell, k) => wrapCell(cell, widths[k]!))
    const height = Math.max(...wrapped.map(cellLines => cellLines.length))
    const out: string[] = []
    for (let h = 0; h < height; h++) {
      const cells = wrapped.map((cellLines, k) => {
        const line = cellLines[h]
        return ` ${line?.text ?? ''}${' '.repeat(Math.max(0, widths[k]! - (line?.width ?? 0)))} `
      })
      out.push(`│${cells.join('│')}│`)
    }
    return out.join('\n')
  }
  const between = rule('├', '┼', '┤')
  const bodyLines = body.length === 0 ? [] : [between, body.map(draw).join(`\n${between}\n`)]

  return { top: rule('┌', '┬', '┐'), head: draw(head), body: [...bodyLines, rule('└', '┴', '┘')].join('\n') }
}

// Gives each column its longest word, then shares the rest of `room` by how much more text each column holds.
const share = (natural: number[], least: number[], room: number): number[] => {
  const extra = room - sum(least)
  const slack = sum(natural) - sum(least)
  const widths = least.map((width, k) => width + Math.floor((extra * (natural[k]! - width)) / slack))
  const last = widths.length - 1
  widths[last] = widths[last]! + room - sum(widths)

  return widths
}

const asList = (header: string[], rows: string[][]): string =>
  rows.map(row => `- **${plain(row[0] ?? '')}** — ${header.slice(1).map((name, k) => `${plain(name)}: ${row[k + 1] ?? ''}`).join(' · ')}`).join('\n')

const toCell = (raw: string): Cell => {
  const words = plain(raw).split(/\s+/).filter(word => word !== '')
  const widths = words.map(widthOf)

  return { words, widths, width: sum(widths) + Math.max(0, words.length - 1) }
}

// The cell's text without inline marks: code spans, links, bold and strikethrough keep their text.
const plain = (cell: string): string =>
  cell.replace(/<br\s*\/?>/gi, ' ').replace(INLINE, (_match, code?: string, link?: string, _mark?: string, inner?: string) => code ?? plain(link ?? inner ?? ''))

const wrapCell = (cell: Cell, width: number): Line[] => {
  const lines: Line[] = []
  let text = ''
  let used = 0
  for (let k = 0; k < cell.words.length; k++) {
    let word = cell.words[k]!
    let wordWidth = cell.widths[k]!
    if (used > 0 && used + 1 + wordWidth <= width) {
      text += ` ${word}`
      used += 1 + wordWidth
      continue
    }
    if (used > 0) lines.push({ text, width: used })
    while (wordWidth > width) {
      const piece = cut(word, width)
      lines.push(piece)
      word = word.slice(piece.text.length)
      wordWidth -= piece.width
    }
    text = word
    used = wordWidth
  }
  lines.push({ text, width: used })

  return lines
}

// The start of `word` that fits `width`, at least one grapheme.
const cut = (word: string, width: number): Line => {
  let text = ''
  let used = 0
  for (const { segment } of graphemes.segment(word)) {
    const segmentWidth = widthOfGrapheme(segment)
    if (used + segmentWidth > width && text !== '') break
    text += segment
    used += segmentWidth
  }

  return { text, width: used }
}

const widthOf = (text: string): number => {
  if (PRINTABLE_ASCII.test(text)) return text.length
  let width = 0
  for (const { segment } of graphemes.segment(text)) width += widthOfGrapheme(segment)

  return width
}

const widthOfGrapheme = (grapheme: string): number => (ZERO_WIDTH.test(grapheme) ? 0 : WIDE.test(grapheme) ? 2 : 1)

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0)
