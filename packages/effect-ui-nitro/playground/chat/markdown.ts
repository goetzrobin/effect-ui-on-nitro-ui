/**
 * A markdown parser for text that arrives a few words at a time.
 *
 * It reads the subset a chat reply uses: paragraphs, headings, bullet and
 * numbered lists (nested), fenced code, block quotes, rules, and inside
 * text bold, italic, inline code and links. No HTML, tables, images,
 * setext headings or indented code.
 *
 * Two things make it fit a stream:
 *
 * - **Open text.** With `open: true` the last block is still being
 *   written. An unclosed `**`, `*`, `` ` `` or `[` shows as if it were
 *   closed, marks at the very end with nothing after them are hidden, and
 *   a half typed closing fence is left out of a code block. So the screen
 *   does not flash raw asterisks while a word is being written. Every
 *   block before the last is read as complete text.
 * - **Only the tail.** `advance` reads again only from the start of the
 *   last block. Every block before it keeps its object, so a renderer that
 *   compares by object draws only the last block again.
 *
 * Paragraph lines are joined with a space, as CommonMark does.
 */

/** A piece of text in one style. Marks that are off are left out. */
export interface Run {
  readonly text: string
  readonly bold?: true
  readonly italic?: true
  readonly code?: true
  /** A link. `''` while its address is still streaming in: shown as a link, not yet tappable. */
  readonly href?: string
}

export type Block =
  | { readonly _tag: 'Paragraph'; readonly key: string; readonly runs: ReadonlyArray<Run> }
  | { readonly _tag: 'Heading'; readonly key: string; readonly level: number; readonly runs: ReadonlyArray<Run> }
  | {
      readonly _tag: 'List'
      readonly key: string
      readonly ordered: boolean
      readonly start: number
      /** Each item is its own blocks: its text, and any list nested in it. */
      readonly items: ReadonlyArray<ReadonlyArray<Block>>
    }
  | { readonly _tag: 'Code'; readonly key: string; readonly lang: string; readonly code: string; readonly isClosed: boolean }
  | { readonly _tag: 'Quote'; readonly key: string; readonly blocks: ReadonlyArray<Block> }
  | { readonly _tag: 'Rule'; readonly key: string }

export interface Options {
  /** The text is still streaming: its last block is not finished. */
  readonly open?: boolean | undefined
}

// LINE ENDS

/** CRLF and lone CR as LF. While open, a CR at the very end may be half of a CRLF, so it waits. */
const normalize = (text: string, open: boolean): string => {
  let out = text.indexOf('\r') === -1 ? text : text.replace(/\r\n/g, '\n')
  if (open && out.endsWith('\r')) out = out.slice(0, -1)
  return out.indexOf('\r') === -1 ? out : out.replace(/\r/g, '\n')
}

// BLOCKS

const FENCE = /^( {0,3})(`{3,}|~{3,})[ \t]*([^`\s]*)[^`]*$/
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const QUOTE = /^ {0,3}> ?/
const ITEM = /^( *)([-*+]|\d{1,9}[.)])( +|$)/

const isBlank = (line: string): boolean => line.trim() === ''
const indentOf = (line: string): number => line.length - line.trimStart().length

interface ItemStart {
  readonly indent: number
  readonly ordered: boolean
  readonly number: number
  /** Where the item's text starts: its marker, and the spaces after it. */
  readonly content: number
}

const itemStart = (line: string): ItemStart | undefined => {
  const found = ITEM.exec(line)
  if (found === null) return undefined
  const [all, spaces, marker, gap] = found as unknown as [string, string, string, string]
  // An empty item at the very end could still become a rule ("-" then "---"): an empty marker
  // with nothing after it is a list item only with a space after it.
  if (gap === '' && line.length === all.length) return undefined
  const ordered = /\d/.test(marker)
  return {
    indent: spaces.length,
    ordered,
    number: ordered ? Number.parseInt(marker, 10) : 1,
    // Five or more spaces after the marker: the text starts one space in.
    content: spaces.length + marker.length + (gap.length > 4 ? 1 : Math.max(gap.length, 1)),
  }
}

/** Whether a line starts a block other than a paragraph. Used to end a paragraph. */
const startsBlock = (line: string): boolean =>
  FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || itemStart(line) !== undefined

interface Range {
  /** The first line, and one past the last. */
  readonly from: number
  readonly to: number
  readonly build: (key: string, open: boolean) => Block
}

/**
 * Splits lines into block ranges. A block's end depends only on lines
 * after its start, so the ranges before the last stay put as text is added.
 */
const ranges = (lines: ReadonlyArray<string>, open: boolean): Array<Range> => {
  const out: Array<Range> = []
  let at = 0
  while (at < lines.length) {
    const line = lines[at]!
    if (isBlank(line)) {
      at++
      continue
    }
    const from = at
    const fence = FENCE.exec(line)
    if (fence !== null) {
      const [, , marks, lang] = fence as unknown as [string, string, string, string]
      const char = marks[0]!
      const closer = new RegExp(`^ {0,3}\\${char}{${marks.length},}[ \\t]*$`)
      let end = at + 1
      while (end < lines.length && !closer.test(lines[end]!)) end++
      const isClosed = end < lines.length
      const body = lines.slice(at + 1, end)
      const to = isClosed ? end + 1 : end
      out.push({
        from,
        to,
        build: (key, isOpen) => {
          let code = body
          // A last line of only fence marks may be a closing fence half typed: leave it out until it is.
          if (!isClosed && isOpen && code.length > 0 && new RegExp(`^ {0,3}\\${char}+$`).test(code[code.length - 1]!)) {
            code = code.slice(0, -1)
          }
          return { _tag: 'Code', key, lang, code: code.join('\n'), isClosed }
        },
      })
      at = to
      continue
    }
    const heading = HEADING.exec(line)
    if (heading !== null) {
      const level = heading[1]!.length
      const text = heading[2] ?? ''
      out.push({ from, to: at + 1, build: (key, isOpen) => ({ _tag: 'Heading', key, level, runs: parseInline(text, isOpen) }) })
      at++
      continue
    }
    if (RULE.test(line)) {
      out.push({ from, to: at + 1, build: key => ({ _tag: 'Rule', key }) })
      at++
      continue
    }
    if (QUOTE.test(line)) {
      let end = at
      while (end < lines.length && QUOTE.test(lines[end]!)) end++
      const inner = lines.slice(at, end).map(each => each.replace(QUOTE, ''))
      out.push({ from, to: end, build: (key, isOpen) => ({ _tag: 'Quote', key, blocks: blocksOf(inner, key, isOpen) }) })
      at = end
      continue
    }
    const first = itemStart(line)
    if (first !== undefined) {
      const items: Array<Array<string>> = []
      let item: Array<string> = []
      let content = first.content
      let end = at
      let blankBefore = false
      while (end < lines.length) {
        const current = lines[end]!
        if (isBlank(current)) {
          blankBefore = true
          item.push('')
          end++
          continue
        }
        // A rule that is not indented under the item ends the list ("- - -" is a rule, not an item).
        if (end !== at && RULE.test(current) && indentOf(current) < content) break
        const next = itemStart(current)
        if (end === at || (next !== undefined && next.indent < content)) {
          // A new item at this level, if it is the same kind of list.
          if (next === undefined || next.ordered !== first.ordered) break
          if (end !== at) items.push(item)
          content = next.content
          item = [current.slice(Math.min(next.content, current.length))]
          blankBefore = false
          end++
          continue
        }
        if (indentOf(current) >= content) {
          item.push(current.slice(content))
          blankBefore = false
          end++
          continue
        }
        // Not indented: it carries on the item's text only straight after it, and only as text.
        if (blankBefore || startsBlock(current)) break
        item.push(current.trimStart())
        end++
      }
      items.push(item)
      // Blank lines at the end belong to whatever comes next.
      while (end > at && isBlank(lines[end - 1]!)) end--
      out.push({
        from,
        to: end,
        build: (key, isOpen) => ({
          _tag: 'List',
          key,
          ordered: first.ordered,
          start: first.number,
          items: items.map((lines, index) => blocksOf(lines, `${key}.${index}`, isOpen && index === items.length - 1)),
        }),
      })
      at = end
      continue
    }
    let end = at + 1
    while (end < lines.length && !isBlank(lines[end]!) && !startsBlock(lines[end]!)) end++
    const text = lines
      .slice(at, end)
      .map(each => each.trim())
      .join(' ')
    out.push({ from, to: end, build: (key, isOpen) => ({ _tag: 'Paragraph', key, runs: parseInline(text, isOpen) }) })
    at = end
  }
  return out
}

const blocksOf = (lines: ReadonlyArray<string>, prefix: string, open: boolean): Array<Block> => {
  const found = ranges(lines, open)
  return found.map((range, index) => range.build(`${prefix}.${index}`, open && index === found.length - 1))
}

export interface Parsed {
  readonly blocks: ReadonlyArray<Block>
}

/** Reads the whole text. With `open`, its last block is still being written. */
export const parse = (text: string, options: Options = {}): Parsed => advance(start(), text, options)

// STREAMING

export interface State {
  /** The text read so far, with LF line ends. */
  readonly text: string
  readonly open: boolean
  readonly blocks: ReadonlyArray<Block>
  /** How many blocks are settled: more text cannot change them. */
  readonly settled: number
  /** Where the first block that is not settled starts in `text`. */
  readonly from: number
  /** Characters read by the step that made this state. For tests and readouts. */
  readonly read: number
}

export const start = (): State => ({ text: '', open: true, blocks: [], settled: 0, from: 0, read: 0 })

const sameRun = (a: Run, b: Run): boolean =>
  a.text === b.text && a.bold === b.bold && a.italic === b.italic && a.code === b.code && a.href === b.href

const sameBlock = (a: Block, b: Block): boolean => {
  if (a._tag !== b._tag || a.key !== b.key) return false
  switch (a._tag) {
    case 'Paragraph':
    case 'Heading': {
      const other = b as typeof a
      if (a._tag === 'Heading' && a.level !== (b as typeof a).level) return false
      return a.runs.length === other.runs.length && a.runs.every((run, index) => sameRun(run, other.runs[index]!))
    }
    case 'Code': {
      const other = b as typeof a
      return a.code === other.code && a.lang === other.lang && a.isClosed === other.isClosed
    }
    case 'Rule':
      return true
    case 'Quote': {
      const other = b as typeof a
      return a.blocks.length === other.blocks.length && a.blocks.every((block, index) => sameBlock(block, other.blocks[index]!))
    }
    case 'List': {
      const other = b as typeof a
      return (
        a.ordered === other.ordered &&
        a.start === other.start &&
        a.items.length === other.items.length &&
        a.items.every(
          (item, index) =>
            item.length === other.items[index]!.length && item.every((block, at) => sameBlock(block, other.items[index]![at]!)),
        )
      )
    }
  }
}

/**
 * The state for `text`, given the state for an earlier text. When `text`
 * goes on from the earlier one, only the blocks that are not settled are
 * read again; the others are kept as they were, by object. A block read
 * again that comes out the same is kept too.
 *
 * The last block is never settled. The one before it is settled only when
 * the last block starts before the last line: a block ends where the next
 * one starts, and a half written last line ("-" that becomes "- item")
 * can still change where that is.
 */
export const advance = (state: State, raw: string, options: Options = {}): State => {
  const open = options.open === true
  const text = normalize(raw, open)
  const goesOn = state.blocks.length > 0 && text.startsWith(state.text)
  const from = goesOn ? state.from : 0
  const kept = goesOn ? state.blocks.slice(0, state.settled) : []
  const tail = text.slice(from)
  const lines = tail.split('\n')
  const found = ranges(lines, open)
  const blocks: Array<Block> = [...kept]
  found.forEach((range, index) => {
    const made = range.build(`b${kept.length + index}`, open && index === found.length - 1)
    const before = goesOn ? state.blocks[kept.length + index] : undefined
    blocks.push(before !== undefined && sameBlock(before, made) ? before : made)
  })
  const lastLine = lines.length - 1
  const unsettled = found.length >= 2 && found[found.length - 1]!.from === lastLine ? 2 : 1
  const first = found[Math.max(0, found.length - unsettled)]
  let offset = from
  for (let line = 0; first !== undefined && line < first.from; line++) offset += lines[line]!.length + 1
  return {
    text,
    open,
    blocks,
    settled: kept.length + Math.max(0, found.length - unsettled),
    from: offset,
    read: tail.length,
  }
}

// INLINE TEXT

interface Marks {
  readonly bold?: true
  readonly italic?: true
  readonly href?: string
}

const PUNCTUATION = /[!-/:-@[-`{-~]/
const isSpace = (char: string | undefined): boolean => char === undefined || /\s/.test(char)
const isWordChar = (char: string | undefined): boolean => char !== undefined && /[\p{L}\p{N}]/u.test(char)

const runLength = (text: string, at: number, char: string): number => {
  let end = at
  while (text[end] === char) end++
  return end - at
}

/** Where a code span of `length` backticks that starts before `from` closes, or -1. */
const codeClose = (text: string, from: number, length: number): number => {
  let at = text.indexOf('`', from)
  while (at !== -1) {
    const run = runLength(text, at, '`')
    if (run === length) return at
    at = text.indexOf('`', at + run)
  }
  return -1
}

/**
 * Where an emphasis run of `length` `char`s that opens before `from`
 * closes, or -1. Code spans and escapes are skipped over.
 */
const emphasisClose = (text: string, from: number, char: string, length: number): number => {
  let at = from
  while (at < text.length) {
    const current = text[at]!
    if (current === '\\') {
      at += 2
      continue
    }
    if (current === '`') {
      const run = runLength(text, at, '`')
      const close = codeClose(text, at + run, run)
      at = close === -1 ? at + run : close + run
      continue
    }
    if (current === char) {
      const run = runLength(text, at, char)
      const canClose = !isSpace(text[at - 1]) && (char !== '_' || !isWordChar(text[at + run]))
      if (run === length && canClose && at > from) return at
      at += run
      continue
    }
    at++
  }
  return -1
}

/** Where the `]` that closes a `[` before `from` is, or -1. */
const bracketClose = (text: string, from: number): number => {
  let depth = 0
  for (let at = from; at < text.length; at++) {
    const char = text[at]
    if (char === '\\') at++
    else if (char === '[') depth++
    else if (char === ']') {
      if (depth === 0) return at
      depth--
    }
  }
  return -1
}

/**
 * Bold, italic, inline code and links in one line of text. With `open`,
 * the text is still being written: see the module comment.
 */
export const parseInline = (text: string, open = false): Array<Run> => {
  const out: Array<Run> = []
  const push = (run: Run): void => {
    if (run.text === '') return
    const last = out[out.length - 1]
    if (last !== undefined && last.bold === run.bold && last.italic === run.italic && last.code === run.code && last.href === run.href) {
      out[out.length - 1] = { ...last, text: last.text + run.text }
    } else out.push(run)
  }
  const plain = (value: string, marks: Marks): void => push({ text: value, ...marks })
  walk(text, open, {}, plain, push)
  return out
}

const walk = (
  text: string,
  open: boolean,
  marks: Marks,
  plain: (value: string, marks: Marks) => void,
  push: (run: Run) => void,
): void => {
  let at = 0
  let buffer = ''
  const flush = (): void => {
    plain(buffer, marks)
    buffer = ''
  }
  /** Whether only marks are left from `from`: nothing to show yet. */
  const onlyMarks = (from: number): boolean => /^[*_`[\]()\s]*$/.test(text.slice(from)) && from < text.length
  while (at < text.length) {
    const char = text[at]!
    if (char === '\\' && at + 1 < text.length && PUNCTUATION.test(text[at + 1]!)) {
      buffer += text[at + 1]
      at += 2
      continue
    }
    if (char === '`') {
      const run = runLength(text, at, '`')
      const close = codeClose(text, at + run, run)
      if (close !== -1) {
        flush()
        let code = text.slice(at + run, close)
        if (code.length > 1 && code.startsWith(' ') && code.endsWith(' ') && code.trim() !== '') code = code.slice(1, -1)
        push({ text: code, ...marks, code: true })
        at = close + run
        continue
      }
      if (open) {
        flush()
        push({ text: text.slice(at + run), ...marks, code: true })
        return
      }
      buffer += text.slice(at, at + run)
      at += run
      continue
    }
    if (char === '*' || char === '_') {
      const run = runLength(text, at, char)
      const length = Math.min(run, 3)
      const canOpen = !isSpace(text[at + run]) && (char !== '_' || !isWordChar(text[at - 1]))
      if (canOpen) {
        const close = emphasisClose(text, at + run, char, run)
        const inner = (end: number) => {
          const next: Marks = {
            ...marks,
            ...(length !== 1 ? { bold: true as const } : {}),
            ...(length !== 2 ? { italic: true as const } : {}),
          }
          walk(text.slice(at + run, end), open && end === text.length, next, plain, push)
        }
        if (close !== -1 && run <= 3) {
          flush()
          inner(close)
          at = close + run
          continue
        }
        if (open && run <= 3) {
          flush()
          inner(text.length)
          return
        }
      } else if (open && onlyMarks(at)) {
        flush()
        return
      }
      buffer += text.slice(at, at + run)
      at += run
      continue
    }
    if (char === '[') {
      const close = bracketClose(text, at + 1)
      const label = (end: number, href: string) => {
        flush()
        walk(text.slice(at + 1, end), open && end === text.length, { ...marks, href }, plain, push)
      }
      if (close !== -1 && text[close + 1] === '(') {
        const end = text.indexOf(')', close + 2)
        if (end !== -1) {
          label(close, text.slice(close + 2, end).trim())
          at = end + 1
          continue
        }
        if (open) {
          label(close, '')
          return
        }
      } else if (close === -1 && open) {
        label(text.length, '')
        return
      } else if (close !== -1 && open && close === text.length - 1) {
        // "[words]" at the very end: an address may follow.
        label(close, '')
        return
      }
      buffer += char
      at++
      continue
    }
    buffer += char
    at++
  }
  flush()
}
