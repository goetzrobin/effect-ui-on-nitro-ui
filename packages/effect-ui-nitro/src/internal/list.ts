/**
 * A native list (Nitro UI's `ListView`) whose rows are Effect UI trees.
 *
 * The phone owns scrolling and keeps only the cells on screen. When it needs
 * a row, it calls the renderer callback given to `applySnapshot` with a cell
 * view, synchronously, and expects the cell drawn when the call returns.
 * So each cell gets its own small Effect UI root, mounted once in that cell
 * view. When the phone reuses the cell for another item, the host calls
 * `root.setProps({ item, index })` and draws it before returning.
 *
 * Effect UI draws on a microtask after a change. Inside the callback there
 * is no time for that, so each cell root is mounted with its own executor
 * (the queue Effect UI puts its draw on). The host drains that queue right
 * after `setProps`. Anything else a row does (a press, a Command) goes
 * through the same queue and is drained on a microtask, as usual.
 *
 * An item's version goes up when the item object for its key is a new
 * object. The phone asks again for rows whose version changed.
 */
import * as Renderer from '@effect/ui/Renderer'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Scope from 'effect/Scope'

import type { ListAnchor, Rows } from '../Nitro.ts'
import type { ListItemDescriptor, NListView, NView } from '../nitro/types.ts'
import type { NitroNode } from './node.ts'

/**
 * Effect UI's executor, by the key its runtime reads it under. Effect UI does
 * not export it; a Context.Reference with the same key is the same entry.
 * Checked by `test/list.test.ts`: a cell is drawn before the callback
 * returns only when this override works.
 */
interface Executor {
  readonly scheduler: undefined
  readonly schedule: (task: () => void) => void
}

const CurrentExecutor = Context.Reference<Executor>('@effect/ui/internal/Executor', {
  defaultValue: () => ({
    scheduler: undefined,
    schedule: task => {
      Promise.resolve().then(task)
    },
  }),
})

export interface ListHooks {
  readonly host: Renderer.Host<NitroNode>
  /** The services rows are mounted with. */
  readonly context: () => Context.Context<never>
  readonly makeCell: (container: NView) => NitroNode
  readonly rowEvent: (list: NitroNode, event: unknown) => void
  /** A cell was drawn: lay it out. */
  readonly rendered: (cell: NitroNode) => void
}

export interface ListController {
  readonly owner: NitroNode
  readonly setRows: (rows: Rows | undefined) => void
  /** The row to keep in view. Sent after the rows, so the phone knows the row. */
  readonly setAnchor: (anchor: ListAnchor | undefined) => void
  /** Sends the rows to the phone, if they changed since the last flush. */
  readonly flush: () => void
  readonly cells: () => Iterable<NitroNode>
  readonly close: () => void
}

interface Cell {
  readonly node: NitroNode
  readonly root: Renderer.Root<unknown, unknown, unknown>
  readonly scope: Scope.Closeable
  readonly row: Rows['row']
}

const ROW_TYPE = 'row'

export const makeListController = (owner: NitroNode, view: NListView, hooks: ListHooks): ListController => {
  let rows: Rows | undefined
  let isDirty = false
  let isApplying = false
  let isPending = false
  let isClosed = false
  let sentEstimate: number | undefined
  let anchor: ListAnchor | undefined
  let sentAnchor: ListAnchor | undefined
  const sameAnchor = (a: ListAnchor | undefined, b: ListAnchor | undefined): boolean =>
    a === b ||
    (a !== undefined && b !== undefined && a.id === b.id && (a.alignment ?? 0) === (b.alignment ?? 0) && a.turn === b.turn)
  const sendAnchor = (): void => {
    if (sameAnchor(anchor, sentAnchor)) return
    sentAnchor = anchor
    view.setAnchorItemId(anchor?.id, anchor?.alignment ?? 0)
  }
  let versions = new Map<string, { readonly item: unknown; readonly version: number }>()
  /** Items the phone may ask for: the new snapshot's and, until it is applied, the old one's. */
  const entries = new Map<string, unknown>()
  const cells = new Map<number, Cell>()

  const queue: Array<() => void> = []
  let isDraining = false
  const drain = (): void => {
    if (isDraining) return
    isDraining = true
    try {
      while (queue.length > 0) queue.shift()!()
    } finally {
      isDraining = false
    }
  }
  const executor: Executor = {
    scheduler: undefined,
    schedule: task => {
      queue.push(task)
      queueMicrotask(drain)
    },
  }

  const closeCell = (cell: Cell): void => {
    Effect.runFork(Scope.close(cell.scope, Exit.void))
  }

  const mountCell = (container: NView, row: Rows['row'], props: unknown): Cell => {
    const node = hooks.makeCell(container)
    const scope = Scope.makeUnsafe()
    const context = Context.merge(
      hooks.context(),
      Context.make(Renderer.Renderer, { host: hooks.host }).pipe(Context.add(CurrentExecutor, executor)),
    )
    const root = Effect.runSync(
      Renderer.mount(row as any, props as never, node, {
        head: false,
        onEmit: (event: unknown) => hooks.rowEvent(owner, event),
      }).pipe(Scope.provide(scope), Effect.provideContext(context as Context.Context<any>)) as Effect.Effect<
        Renderer.Root<unknown, unknown, unknown>
      >,
    )
    return { node, root, scope, row }
  }

  const render = (cellId: number, container: NView, itemId: string, index: number): void => {
    if (isClosed || rows === undefined) return
    if (!entries.has(itemId)) throw new Error(`The native list asked for an item it was not given: ${itemId}`)
    const props = { item: entries.get(itemId), index }
    let cell = cells.get(cellId)
    if (cell !== undefined && cell.row !== rows.row) {
      closeCell(cell)
      cell = undefined
    }
    if (cell === undefined) {
      cell = mountCell(container, rows.row, props)
      cells.set(cellId, cell)
    } else {
      cell.root.setProps(props)
    }
    drain()
    hooks.rendered(cell.node)
  }

  const apply = (): void => {
    if (isApplying) {
      isPending = true
      return
    }
    isApplying = true
    const current = rows
    const items = current?.items ?? []
    const next = new Map<string, { readonly item: unknown; readonly version: number }>()
    const descriptors: Array<ListItemDescriptor> = []
    for (const item of items) {
      const id = current!.key(item)
      if (next.has(id)) throw new Error(`Two list items have the key ${id}`)
      const before = versions.get(id)
      const version = before === undefined ? 0 : before.item === item ? before.version : before.version + 1
      next.set(id, { item, version })
      entries.set(id, item)
      const height = current!.height?.(item)
      descriptors.push(height === undefined ? { id, type: ROW_TYPE, version } : { id, type: ROW_TYPE, version, height })
    }
    versions = next
    const estimate = current?.estimatedHeight
    if (estimate !== sentEstimate) {
      view.setEstimatedItemSize(estimate)
      sentEstimate = estimate
    }
    view.applySnapshot(descriptors, false, render, () => {
      if (isClosed) return
      for (const id of [...entries.keys()]) if (!versions.has(id)) entries.delete(id)
      isApplying = false
      if (isPending) {
        isPending = false
        apply()
      }
    })
  }

  return {
    owner,
    setRows: next => {
      if (next === rows) return
      rows = next
      isDirty = true
    },
    setAnchor: next => {
      anchor = next
    },
    flush: () => {
      if (isClosed) return
      if (isDirty) {
        isDirty = false
        apply()
      }
      sendAnchor()
    },
    cells: () => [...cells.values()].map(cell => cell.node),
    close: () => {
      if (isClosed) return
      isClosed = true
      view.clearDataSource()
      for (const cell of cells.values()) closeCell(cell)
      cells.clear()
      entries.clear()
    },
  }
}
