/** What the fake needs from time: run a function later, and cancel it. */
export interface Clock {
  schedule(delayMs: number, task: () => void): () => void
}

/** Real time, through setTimeout. */
export const realClock: Clock = {
  schedule(delayMs, task) {
    const handle = setTimeout(task, delayMs)
    return () => clearTimeout(handle)
  },
}

interface Task {
  at: number
  order: number
  run: () => void
  cancelled: boolean
}

/** Time that moves only when a test calls `advance`. */
export class TestClock implements Clock {
  #now = 0
  #order = 0
  #tasks: Task[] = []

  get now(): number {
    return this.#now
  }

  /** How many tasks are waiting to run. */
  get pending(): number {
    return this.#tasks.length
  }

  schedule(delayMs: number, run: () => void): () => void {
    const task: Task = { at: this.#now + Math.max(0, delayMs), order: this.#order++, run, cancelled: false }
    this.#tasks.push(task)
    return () => {
      task.cancelled = true
      this.#tasks = this.#tasks.filter((t) => t !== task)
    }
  }

  /** Moves time forward by `ms`, running each task that falls due, in time order. */
  advance(ms: number): void {
    const target = this.#now + ms
    for (;;) {
      let next: Task | undefined
      for (const task of this.#tasks) {
        if (task.at > target) continue
        if (next === undefined || task.at < next.at || (task.at === next.at && task.order < next.order)) next = task
      }
      if (next === undefined) break
      this.#tasks = this.#tasks.filter((t) => t !== next)
      this.#now = next.at
      next.run()
    }
    this.#now = target
  }
}
