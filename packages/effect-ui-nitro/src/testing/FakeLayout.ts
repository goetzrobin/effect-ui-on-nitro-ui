/**
 * A stand-in for Nitro UI's layout engine (the global `nitroLayout`), for
 * tests in Node.
 *
 * It keeps a tree of layout nodes and records every value a setter gives a
 * node, so a test can check that `layout={{ padding: 8 }}` reached the
 * engine. It does not compute any layout: `NLSolve` and `NLApplyLayout` are
 * only counted.
 *
 * Nitro UI's setters read the engine's constants when their module loads, so
 * `installFakeLayout()` must run before anything imports the host. The test
 * setup file does that.
 */
import type { LayoutAPI } from '../nitro/types.ts'

export class FakeLayoutNode {
  parent: FakeLayoutNode | undefined
  readonly children: Array<FakeLayoutNode> = []
  /** What the setters last gave this node, by setter name without `NLSet` (and `:edge` for edges). */
  readonly values: Record<string, ReadonlyArray<unknown>> = {}
  hidden = false
  constructor(readonly handle: number) {}
}

export interface FakeLayout {
  /** A new layout node, and the number a fake view hands out as `layoutNodePtr`. */
  readonly newHandle: () => number
  readonly node: (handle: number) => FakeLayoutNode
  /** Every `NLSolve`, in order. */
  readonly solves: Array<{ readonly root: FakeLayoutNode; readonly width: number; readonly height: number }>
  /** How many times `NLApplyLayout` ran. */
  applies: number
}

const constants = {
  NLPoint: 0,
  NLPercent: 1,
  NLColumn: 0,
  NLRow: 1,
  NLRowReverse: 2,
  NLColumnReverse: 3,
  NLNoWrap: 0,
  NLWrap: 1,
  NLWrapReverse: 2,
  NLJustifyStart: 0,
  NLJustifyCenter: 1,
  NLJustifyEnd: 2,
  NLJustifySpaceBetween: 3,
  NLJustifySpaceAround: 4,
  NLJustifySpaceEvenly: 5,
  NLAlignAuto: 0,
  NLAlignStretch: 1,
  NLAlignStart: 2,
  NLAlignEnd: 3,
  NLAlignCenter: 4,
  NLAlignBaseline: 5,
  NLAbsolute: 0,
  NLRelative: 1,
  NLStatic: 2,
  NLOverflowVisible: 0,
  NLOverflowHidden: 1,
  NLOverflowScroll: 2,
  NLLeft: 0,
  NLRight: 1,
  NLTop: 2,
  NLBottom: 3,
} as const

const EDGE_SETTERS = new Set(['Inset', 'Margin', 'Padding', 'Border'])

let installed: FakeLayout | undefined

/** The fake installed by `installFakeLayout`. */
export const fakeLayout = (): FakeLayout => {
  if (installed === undefined) throw new Error('installFakeLayout() has not run. Add test/setup.ts to the Vitest setup files.')
  return installed
}

export const installFakeLayout = (): FakeLayout => {
  if (installed !== undefined) return installed
  const nodes = new Map<number, FakeLayoutNode>()
  const NULL = new FakeLayoutNode(0)
  let next = 1
  const layout: FakeLayout = {
    newHandle: () => {
      const handle = next++
      nodes.set(handle, new FakeLayoutNode(handle))
      return handle
    },
    node: handle => {
      const found = nodes.get(handle)
      if (found === undefined) throw new Error(`No layout node ${handle}`)
      return found
    },
    solves: [],
    applies: 0,
  }
  const asNode = (ref: unknown): FakeLayoutNode => ref as FakeLayoutNode
  const detach = (child: FakeLayoutNode): void => {
    const parent = child.parent
    if (parent === undefined) return
    parent.children.splice(parent.children.indexOf(child), 1)
    child.parent = undefined
  }
  const attach = (parent: FakeLayoutNode, child: FakeLayoutNode, index: number): void => {
    // The real engine refuses a child that has a parent. So does this one.
    if (child.parent !== undefined) throw new Error(`Layout node ${child.handle} already has a parent`)
    parent.children.splice(index, 0, child)
    child.parent = parent
  }
  const api: Record<string, unknown> = {
    ...constants,
    NLNullNode: () => NULL,
    NLNodeFromHandle: (handle: number) => layout.node(handle),
    NLParent: (node: unknown) => asNode(node).parent ?? NULL,
    NLFirstChild: (node: unknown) => asNode(node).children[0] ?? NULL,
    NLNextSibling: (node: unknown) => {
      const self = asNode(node)
      const siblings = self.parent?.children ?? []
      return siblings[siblings.indexOf(self) + 1] ?? NULL
    },
    NLChildCount: (node: unknown) => asNode(node).children.length,
    NLAppendChild: (parent: unknown, child: unknown) => {
      attach(asNode(parent), asNode(child), asNode(parent).children.length)
    },
    NLInsertBefore: (parent: unknown, child: unknown, before: unknown) => {
      const index = asNode(parent).children.indexOf(asNode(before))
      if (index < 0) throw new Error('NLInsertBefore: the reference node is not a child')
      attach(asNode(parent), asNode(child), index)
    },
    NLRemoveChild: (parent: unknown, child: unknown) => {
      if (asNode(child).parent !== asNode(parent)) throw new Error('NLRemoveChild: not a child of this parent')
      detach(asNode(child))
    },
    NLSolve: (root: unknown, width: number, height: number) => {
      layout.solves.push({ root: asNode(root), width, height })
    },
    NLApplyLayout: () => {
      layout.applies++
    },
    NLSetHidden: (node: unknown, hidden: boolean) => {
      asNode(node).hidden = hidden
    },
  }
  const setter = (name: string) => {
    const key = name.slice('NLSet'.length)
    return EDGE_SETTERS.has(key)
      ? (node: unknown, edge: number, ...rest: Array<unknown>) => {
          asNode(node).values[`${key}:${edge}`] = rest
        }
      : (node: unknown, ...rest: Array<unknown>) => {
          asNode(node).values[key] = rest
        }
  }
  const proxy = new Proxy(api, {
    get: (target, name) => {
      if (typeof name !== 'string') return undefined
      if (name in target) return target[name]
      if (name.startsWith('NLSet')) {
        const made = setter(name)
        target[name] = made
        return made
      }
      throw new Error(`The fake layout engine has no ${name}`)
    },
  })
  ;(globalThis as { nitroLayout?: unknown }).nitroLayout = proxy as unknown as LayoutAPI
  installed = layout
  return layout
}
