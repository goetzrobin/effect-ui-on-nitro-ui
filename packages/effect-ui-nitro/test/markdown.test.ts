/**
 * The streaming markdown parser. Written before the parser: each case is
 * something a reply streamed word by word does to it.
 */
import { describe, expect, it } from 'vitest'

import { type Block, type Run, advance, parse, parseInline, start } from '../playground/chat/markdown.ts'

/** Blocks without their keys, for shorter expectations. */
const shape = (blocks: ReadonlyArray<Block>): unknown =>
  blocks.map(block => {
    const { key: _key, ...rest } = block as Block & { key: string }
    if (rest._tag === 'List') return { ...rest, items: rest.items.map(item => shape(item)) }
    if (rest._tag === 'Quote') return { ...rest, blocks: shape(rest.blocks) }
    return rest
  })

const p = (...runs: Array<Run>) => ({ _tag: 'Paragraph', runs })
const t = (text: string, marks: Omit<Run, 'text'> = {}): Run => ({ text, ...marks })

describe('blocks', () => {
  it('splits paragraphs at blank lines and joins the lines of one with spaces', () => {
    expect(shape(parse('one\ntwo\n\n\nthree').blocks)).toEqual([p(t('one two')), p(t('three'))])
  })

  it('reads headings of each level, with or without closing hashes', () => {
    expect(shape(parse('# One\n## Two ##\n### Three').blocks)).toEqual([
      { _tag: 'Heading', level: 1, runs: [t('One')] },
      { _tag: 'Heading', level: 2, runs: [t('Two')] },
      { _tag: 'Heading', level: 3, runs: [t('Three')] },
    ])
  })

  it('needs a space after the hashes', () => {
    expect(shape(parse('#tag').blocks)).toEqual([p(t('#tag'))])
  })

  it('reads a fenced code block with its language, keeping its text as written', () => {
    const text = '```ts\nconst a = **b**\n\n  indented\n```\nafter'
    expect(shape(parse(text).blocks)).toEqual([
      { _tag: 'Code', lang: 'ts', code: 'const a = **b**\n\n  indented', isClosed: true },
      p(t('after')),
    ])
  })

  it('takes tildes as a fence, and a shorter fence does not close a longer one', () => {
    expect(shape(parse('~~~\na\n~~~').blocks)).toEqual([{ _tag: 'Code', lang: '', code: 'a', isClosed: true }])
    expect(shape(parse('````\n```\n````').blocks)).toEqual([{ _tag: 'Code', lang: '', code: '```', isClosed: true }])
  })

  it('reads bullet and numbered lists, and a numbered list keeps its first number', () => {
    expect(shape(parse('- a\n- b\n\n3. c\n4. d').blocks)).toEqual([
      { _tag: 'List', ordered: false, start: 1, items: [[p(t('a'))], [p(t('b'))]] },
      { _tag: 'List', ordered: true, start: 3, items: [[p(t('c'))], [p(t('d'))]] },
    ])
  })

  it('nests a list indented under an item, at two or four spaces', () => {
    const nested = {
      _tag: 'List',
      ordered: false,
      start: 1,
      items: [[p(t('a')), { _tag: 'List', ordered: false, start: 1, items: [[p(t('a1'))], [p(t('a2'))]] }], [p(t('b'))]],
    }
    expect(shape(parse('- a\n  - a1\n  - a2\n- b').blocks)).toEqual([nested])
    expect(shape(parse('- a\n    - a1\n    - a2\n- b').blocks)).toEqual([nested])
  })

  it('nests a bullet list in a numbered one, three levels deep', () => {
    const blocks = parse('1. one\n   - two\n     - three').blocks
    const one = blocks[0] as Extract<Block, { _tag: 'List' }>
    const two = one.items[0]![1] as Extract<Block, { _tag: 'List' }>
    const three = two.items[0]![1] as Extract<Block, { _tag: 'List' }>
    expect(one.ordered).toBe(true)
    expect(two.ordered).toBe(false)
    expect(shape(three.items[0]!)).toEqual([p(t('three'))])
  })

  it('keeps a list going across blank lines between items, and ends it at a paragraph that is not indented', () => {
    expect(shape(parse('- a\n\n- b\n\nafter').blocks)).toEqual([
      { _tag: 'List', ordered: false, start: 1, items: [[p(t('a'))], [p(t('b'))]] },
      p(t('after')),
    ])
  })

  it('joins a line that follows an item straight away to that item', () => {
    expect(shape(parse('- a\nmore').blocks)).toEqual([{ _tag: 'List', ordered: false, start: 1, items: [[p(t('a more'))]] }])
  })

  it('starts a new list when the marker changes from bullets to numbers', () => {
    expect((shape(parse('- a\n1. b').blocks) as Array<any>).map((each: any) => each.ordered)).toEqual([false, true])
  })

  it('lets a list start straight after a paragraph line', () => {
    expect(shape(parse('Steps:\n1. warm up').blocks)).toEqual([
      p(t('Steps:')),
      { _tag: 'List', ordered: true, start: 1, items: [[p(t('warm up'))]] },
    ])
  })

  it('reads a block quote with a list inside it', () => {
    expect(shape(parse('> said\n> - a').blocks)).toEqual([
      { _tag: 'Quote', blocks: [p(t('said')), { _tag: 'List', ordered: false, start: 1, items: [[p(t('a'))]] }] },
    ])
  })

  it('reads a line of three dashes, stars or underscores as a rule, not a list', () => {
    expect(shape(parse('a\n\n---\n\n* * *').blocks)).toEqual([p(t('a')), { _tag: 'Rule' }, { _tag: 'Rule' }])
  })

  it('reads CRLF and lone CR line ends as LF', () => {
    const lf = parse('# H\n\n- a\n- b\n\ntext')
    expect(parse('# H\r\n\r\n- a\r\n- b\r\n\r\ntext').blocks).toEqual(lf.blocks)
    expect(parse('# H\r\r- a\r- b\r\rtext').blocks).toEqual(lf.blocks)
  })

  it('gives each top level block a key by its place', () => {
    expect(parse('a\n\nb\n\n- c').blocks.map(block => block.key)).toEqual(['b0', 'b1', 'b2'])
  })
})

describe('inline text', () => {
  it('reads bold, italic, code and links', () => {
    expect(parseInline('a **b** *c* `d` [e](https://x.org)')).toEqual([
      t('a '),
      t('b', { bold: true }),
      t(' '),
      t('c', { italic: true }),
      t(' '),
      t('d', { code: true }),
      t(' '),
      t('e', { href: 'https://x.org' }),
    ])
  })

  it('reads underscores as emphasis, but not inside a word', () => {
    expect(parseInline('__b__ _i_ snake_case_name')).toEqual([
      t('b', { bold: true }),
      t(' '),
      t('i', { italic: true }),
      t(' snake_case_name'),
    ])
  })

  it('nests italic in bold, and reads three stars as both', () => {
    expect(parseInline('**a *b* c** ***d***')).toEqual([
      t('a ', { bold: true }),
      t('b', { bold: true, italic: true }),
      t(' c', { bold: true }),
      t(' '),
      t('d', { bold: true, italic: true }),
    ])
  })

  it('leaves stars with spaces around them, and escaped marks, as they are', () => {
    expect(parseInline('2 * 3 * 4 and \\*not\\*')).toEqual([t('2 * 3 * 4 and *not*')])
  })

  it('keeps marks inside code as written', () => {
    expect(parseInline('`**a**` and ``a ` b``')).toEqual([t('**a**', { code: true }), t(' and '), t('a ` b', { code: true })])
  })

  it('bolds the words of a link', () => {
    expect(parseInline('[**go**](u)')).toEqual([t('go', { bold: true, href: 'u' })])
  })

  it('shows unclosed marks as written once the text is complete', () => {
    expect(parseInline('a **b')).toEqual([t('a **b')])
    expect(parseInline('a `b')).toEqual([t('a `b')])
    expect(parseInline('a [b](c')).toEqual([t('a [b](c')])
  })
})

describe('text that is still streaming', () => {
  const open = (text: string) => parseInline(text, true)

  it('shows an unclosed bold, italic or code as if it were closed', () => {
    expect(open('Hello **wor')).toEqual([t('Hello '), t('wor', { bold: true })])
    expect(open('Hello *wor')).toEqual([t('Hello '), t('wor', { italic: true })])
    expect(open('run `npm i')).toEqual([t('run '), t('npm i', { code: true })])
    expect(open('**a *b')).toEqual([t('a ', { bold: true }), t('b', { bold: true, italic: true })])
  })

  it('hides marks at the very end that have nothing after them yet', () => {
    expect(open('Hello **')).toEqual([t('Hello ')])
    expect(open('Hello *')).toEqual([t('Hello ')])
    expect(open('Hello `')).toEqual([t('Hello ')])
    expect(open('Hello [')).toEqual([t('Hello ')])
    expect(open('**a** and **')).toEqual([t('a', { bold: true }), t(' and ')])
  })

  it('shows the words of a link whose address is still coming, as a link that cannot be opened yet', () => {
    expect(open('see [the doc')).toEqual([t('see '), t('the doc', { href: '' })])
    expect(open('see [the doc](https://ex')).toEqual([t('see '), t('the doc', { href: '' })])
    expect(open('see [the doc](https://ex.org)')).toEqual([t('see '), t('the doc', { href: 'https://ex.org' })])
  })

  it('shows an unclosed code fence as code, without a half typed closing fence', () => {
    expect(shape(parse('```py\nprint(1)', { open: true }).blocks)).toEqual([
      { _tag: 'Code', lang: 'py', code: 'print(1)', isClosed: false },
    ])
    expect(shape(parse('```py\nprint(1)\n``', { open: true }).blocks)).toEqual([
      { _tag: 'Code', lang: 'py', code: 'print(1)', isClosed: false },
    ])
    // Complete text keeps what it has: the backticks are code.
    expect(shape(parse('```py\nprint(1)\n``').blocks)).toEqual([
      { _tag: 'Code', lang: 'py', code: 'print(1)\n``', isClosed: false },
    ])
  })

  it('treats only the last block as open', () => {
    expect(shape(parse('a **b\n\nc **d', { open: true }).blocks)).toEqual([p(t('a **b')), p(t('c '), t('d', { bold: true }))])
  })

  it('opens the deepest last paragraph, inside a list', () => {
    expect(shape(parse('- a\n- b **c', { open: true }).blocks)).toEqual([
      { _tag: 'List', ordered: false, start: 1, items: [[p(t('a'))], [p(t('b '), t('c', { bold: true }))]] },
    ])
  })

  it('keeps a CR that may be the first half of a CRLF out of the text', () => {
    expect(parse('a\r', { open: true }).blocks).toEqual(parse('a', { open: true }).blocks)
  })
})

const DOCS = [
  '# Plan\n\nWarm up for **ten minutes**, then:\n\n1. Sprint *hard*\n2. Walk back\n   - breathe\n   - `count` steps\n\n> Rest is training too.\n\n```js\nconst laps = 4\n```\n\nSee [the guide](https://example.org/guide). Done.',
  'Intro line\nstill intro\n- a\n\n- b\n  more b\n\n---\n\n## End ##\n',
  '```\nunclosed fence\n\n# not a heading\n',
  '> quote **one**\n> - item\n\nafter *quote*\r\nline two\r\n\r\n3. three\r\n4. four',
]

describe('streaming one character at a time', () => {
  it('gives the same blocks as parsing the whole text at each step', () => {
    for (const doc of DOCS) {
      let state = start()
      for (let end = 1; end <= doc.length; end++) {
        const prefix = doc.slice(0, end)
        state = advance(state, prefix, { open: true })
        expect(state.blocks, `${JSON.stringify(prefix)}`).toEqual(parse(prefix, { open: true }).blocks)
      }
      state = advance(state, doc, { open: false })
      expect(state.blocks).toEqual(parse(doc).blocks)
    }
  })

  it('gives the same blocks as parsing the whole text, for made up replies', () => {
    const pieces = ['# H', '- a', '  - b', '1. c', '> q', '```', 'code *x*', '---', 'text **b** `c` [l](u)', '', '', '*i', '- - -', '   4) d']
    let seed = 7
    const next = () => (seed = (seed * 48271) % 2147483647)
    for (let doc = 0; doc < 40; doc++) {
      const text = Array.from({ length: 8 }, () => pieces[next() % pieces.length]).join(next() % 5 === 0 ? '\r\n' : '\n')
      let state = start()
      for (let end = 1; end <= text.length; end++) {
        state = advance(state, text.slice(0, end), { open: true })
        expect(state.blocks, JSON.stringify(text.slice(0, end))).toEqual(parse(text.slice(0, end), { open: true }).blocks)
      }
    }
  })

  it('keeps every block but the last as the same object, so only the last is drawn again', () => {
    const doc = DOCS[0]!
    let state = start()
    let kept = 0
    for (let end = 1; end <= doc.length; end++) {
      const before = state.blocks
      state = advance(state, doc.slice(0, end), { open: true })
      const settled = Math.min(before.length, state.blocks.length) - 1
      for (let index = 0; index < settled; index++) {
        expect(state.blocks[index]).toBe(before[index])
        kept++
      }
    }
    expect(kept).toBeGreaterThan(100)
  })

  it('keeps the last block too when a step does not change it', () => {
    const one = advance(start(), 'a **b', { open: true })
    // While open, "a **b" already shows "b" in bold, so closing it changes nothing.
    const two = advance(one, 'a **b**', { open: true })
    expect(two.blocks[0]).toBe(one.blocks[0])
  })

  it('starts again from nothing when the text is not a continuation', () => {
    const one = advance(start(), 'abc\n\ndef', { open: true })
    const two = advance(one, 'xyz', { open: true })
    expect(two.blocks).toEqual(parse('xyz', { open: true }).blocks)
  })

  it('reads again only the last block, so a long reply costs about its length', () => {
    const paragraphs = Array.from({ length: 400 }, (_, index) => `Paragraph ${index} has **some** words in it.`)
    const doc = paragraphs.join('\n\n')
    let state = start()
    let read = 0
    for (let end = 1; end <= doc.length; end += 3) {
      state = advance(state, doc.slice(0, end), { open: true })
      read += state.read
    }
    expect(state.blocks).toHaveLength(400)
    // Reading the whole text each step would be about doc.length squared / 6 (over 10 million).
    expect(read).toBeLessThan(doc.length * 30)
  })

  it('parses a very long reply at once without trouble', () => {
    const doc = Array.from({ length: 5000 }, (_, index) => (index % 3 === 0 ? `- item ${index}` : `Line ${index} with *marks*`)).join('\n\n')
    const started = performance.now()
    const { blocks } = parse(doc)
    expect(performance.now() - started).toBeLessThan(2000)
    expect(blocks.length).toBeGreaterThan(1000)
  })
})
