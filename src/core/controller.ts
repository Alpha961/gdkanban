/**
 * gdkanban 看板控制器：分类 + 任务账本的唯一状态所有者，以及视图状态。
 *
 * 与原版 dsh-task-board 的区别：持有整个 Ledger（categories + tasks），
 * 新增分类 CRUD，任务改分类走 categoryId（原版是固定的 status 泳道），
 * 执行态走 runState（idle/running/done/failed，真实 session 驱动）。
 */
import { ExecutionService, type ExecutionEvent } from './execution.ts'
import type { LedgerStore } from './store.ts'
import {
  createCategory,
  createTask,
  detachCategoryFromTasks,
  settleExecution,
  startExecution,
  withCategory,
  withCategoryColor,
  withCategoryName,
  withRunState,
  type Category,
  type NewCategoryInput,
  type NewTaskInput,
  type TaskRecord,
} from './tasks.ts'
import { applyCreateTask } from './use-cases/task-create.ts'
import { applyDeleteTask } from './use-cases/task-delete.ts'
import { applyScheduleNextRun, applySetSchedule } from './use-cases/task-schedule.ts'
import { applyUpdateTask, type TaskUpdatePatch } from './use-cases/task-update.ts'

/** The sessions face the controller needs for navigation awareness. */
export interface SessionsControllerFace {
  list: {
    getSnapshot(): { current: string | undefined }
    subscribe(fn: () => void): () => void
  }
  /** Select a session as current (navigates the conversation view). */
  open(id: string): void
}

/** The workspaces face the controller needs to list workspaces for task binding. */
export interface WorkspacesControllerFace {
  list: {
    getSnapshot(): { items: readonly { workspaceId: string; title?: string }[] }
  }
}

/** Controller dependencies (all swappable in tests). */
export interface ControllerDeps {
  store: LedgerStore
  exec: ExecutionService
  sessions: SessionsControllerFace
  /** Optional workspaces face for task → workspace binding. */
  workspaces?: WorkspacesControllerFace
  /** Clock; defaults to Date.now. */
  now?: () => number
  /** Id minting; defaults to a random-uuid. */
  uuid?: () => string
  /** Debounce (ms) for session-list-changed reconciles; defaults to 350. */
  reconcileDebounceMs?: number
}

/** Immutable controller snapshot for UI subscriptions. */
export interface ControllerSnapshot {
  categories: readonly Category[]
  tasks: readonly TaskRecord[]
  boardOpen: boolean
  selectedTaskId: string | undefined
}

/** The selected task (resolved from the ledger), or undefined. */
export function selectedTaskOf(snapshot: ControllerSnapshot): TaskRecord | undefined {
  if (snapshot.selectedTaskId === undefined) return undefined
  return snapshot.tasks.find(task => task.id === snapshot.selectedTaskId)
}

function randomUuid(): string {
  const bytes = globalThis.crypto?.getRandomValues(new Uint8Array(16))
  if (bytes === undefined) {
    return `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function currentOf(sessions: SessionsControllerFace): string | undefined {
  return sessions.list.getSnapshot().current
}

/**
 * Board controller (see module doc). All mutations bump the snapshot and
 * persist through the store; UI and DOM mounts subscribe and re-render.
 */
export class BoardController {
  private categories: Category[] = []
  private tasks: TaskRecord[] = []
  private boardOpen = false
  private selectedTaskId: string | undefined
  private listeners = new Set<() => void>()
  private disposers: Array<() => void> = []
  private readonly now: () => number
  private readonly uuid: () => string

  constructor(private readonly deps: ControllerDeps) {
    this.now = deps.now ?? (() => Date.now())
    this.uuid = deps.uuid ?? randomUuid
  }

  // --- lifecycle -------------------------------------------------------------

  start(): void {
    this.reloadLedger()
    void this.reconcileRunningTasks()
    const unsubscribeExternal = this.deps.store.subscribeExternal?.(() => {
      this.reloadLedger()
      this.notify()
    })
    if (unsubscribeExternal !== undefined) this.disposers.push(unsubscribeExternal)
    this.disposers.push(this.deps.sessions.list.subscribe(() => {
      this.onSessionsChanged()
    }))
    this.notify()
  }

  dispose(): void {
    for (const dispose of this.disposers.splice(0)) dispose()
    this.listeners.clear()
    if (this.reconcileTimer !== undefined) clearTimeout(this.reconcileTimer)
    this.reconcileTimer = undefined
  }

  // --- snapshot / subscription ------------------------------------------------

  getSnapshot(): ControllerSnapshot {
    return {
      categories: this.categories,
      tasks: this.tasks,
      boardOpen: this.boardOpen,
      selectedTaskId: this.selectedTaskId,
    }
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }

  /** List workspaces available for task binding (empty when no face is wired). */
  getWorkspaces(): readonly { workspaceId: string; title?: string }[] {
    return this.deps.workspaces?.list.getSnapshot().items ?? []
  }

  // --- view state -------------------------------------------------------------

  openBoard(): void {
    if (this.boardOpen) return
    this.lastCurrent = currentOf(this.deps.sessions)
    this.boardOpen = true
    this.notify()
  }

  closeBoard(): void {
    if (!this.boardOpen) return
    this.boardOpen = false
    this.notify()
  }

  toggleBoard(): void {
    if (this.boardOpen) this.closeBoard()
    else this.openBoard()
  }

  openTask(id: string): void {
    if (this.tasks.some(task => task.id === id)) {
      this.selectedTaskId = id
      this.notify()
    }
  }

  closeTask(): void {
    if (this.selectedTaskId === undefined) return
    this.selectedTaskId = undefined
    this.notify()
  }

  // --- category CRUD ----------------------------------------------------------

  createCategory(input: NewCategoryInput): Category | undefined {
    if (input.name.trim() === '') return undefined
    const category = createCategory(input, this.now(), this.uuid(), this.categories.length)
    this.categories = [...this.categories, category]
    this.persistAndNotify()
    return category
  }

  renameCategory(id: string, name: string): boolean {
    if (name.trim() === '') return false
    let changed = false
    this.categories = this.categories.map(category =>
      category.id === id ? (changed = true, withCategoryName(category, name)) : category)
    if (changed) this.persistAndNotify()
    return changed
  }

  recolorCategory(id: string, color: string | undefined): boolean {
    let changed = false
    this.categories = this.categories.map(category =>
      category.id === id ? (changed = true, withCategoryColor(category, color)) : category)
    if (changed) this.persistAndNotify()
    return changed
  }

  /** Delete a category; its tasks fall back to 未分类 (categoryId = null). */
  deleteCategory(id: string): void {
    if (!this.categories.some(category => category.id === id)) return
    this.categories = this.categories.filter(category => category.id !== id)
    this.tasks = detachCategoryFromTasks(this.tasks, id, this.now())
    this.persistAndNotify()
  }

  // --- task mutations ----------------------------------------------------------

  createTask(input: NewTaskInput): TaskRecord | undefined {
    const { task, tasks } = applyCreateTask(this.tasks, input, this.now(), this.uuid())
    if (task === undefined) return undefined
    this.tasks = [...tasks]
    this.persistAndNotify()
    return task
  }

  updateTask(id: string, patch: TaskUpdatePatch): void {
    this.tasks = [...applyUpdateTask(this.tasks, id, patch, this.now())]
    this.persistAndNotify()
  }

  /** Move a task into a category (null = 未分类). */
  moveTask(id: string, categoryId: string | null): void {
    this.tasks = this.tasks.map(task =>
      task.id === id ? withCategory(task, categoryId, this.now()) : task)
    this.persistAndNotify()
  }

  deleteTask(id: string): void {
    const { tasks, selectionCleared } = applyDeleteTask(this.tasks, this.selectedTaskId, id)
    this.tasks = [...tasks]
    if (selectionCleared) this.selectedTaskId = undefined
    this.persistAndNotify()
  }

  // --- scheduling ---------------------------------------------------------------

  setSchedule(id: string, patch: { enabled?: boolean; cron?: string }): boolean {
    const { tasks, applied } = applySetSchedule(this.tasks, id, patch, this.now())
    if (!applied) return false
    this.tasks = [...tasks]
    this.persistAndNotify()
    return true
  }

  applyScheduleNextRun(id: string, nextRunAt: number | undefined, lastTriggeredAt: number | undefined): void {
    const next = applyScheduleNextRun(this.tasks, id, nextRunAt, lastTriggeredAt, this.now())
    this.tasks = [...next]
    this.persistAndNotify()
  }

  openSession(sessionId: string): void {
    this.deps.sessions.open(sessionId)
  }

  // --- execution ---------------------------------------------------------------

  async runTask(id: string): Promise<boolean> {
    const task = this.tasks.find(candidate => candidate.id === id)
    if (task === undefined || task.runState === 'running') return false
    const { task: next, execution } = startExecution(task, this.now(), this.uuid())
    this.tasks = this.tasks.map(candidate => candidate.id === id ? next : candidate)
    this.persistAndNotify()
    this.activeExecutionIds.add(execution.id)
    await this.deps.exec.run(next, execution, (event) => { this.handleExecutionEvent(event) })
    return true
  }

  /** Re-run a settled task: move it back to 'idle' first, then execute. */
  async rerunTask(id: string): Promise<void> {
    const task = this.tasks.find(candidate => candidate.id === id)
    if (task === undefined) return
    if (task.runState !== 'running') {
      this.tasks = this.tasks.map(candidate =>
        candidate.id === id ? withRunState(candidate, 'idle', this.now()) : candidate)
      this.persistAndNotify()
    }
    await this.runTask(id)
  }

  private handleExecutionEvent(event: ExecutionEvent): void {
    if (event.kind === 'started') {
      this.tasks = this.tasks.map(task => task.id === event.taskId
        ? attachSessionId(task, event.executionId, event.sessionId, this.now())
        : task)
      this.persistAndNotify()
      return
    }
    this.activeExecutionIds.delete(event.executionId)
    this.tasks = this.tasks.map(task => task.id === event.taskId
      ? settleExecution(task, event.executionId, event.outcome, this.now(), event.error)
      : task)
    this.persistAndNotify()
  }

  // --- internals ---------------------------------------------------------------

  private reloadLedger(): void {
    const ledger = this.deps.store.load()
    this.categories = ledger.categories
    this.tasks = ledger.tasks
  }

  private onSessionsChanged(): void {
    this.scheduleReconcile()
    if (!this.boardOpen) return
    const current = currentOf(this.deps.sessions)
    if (current !== this.lastCurrent) this.closeBoard()
    this.lastCurrent = current
  }

  private lastCurrent: string | undefined = undefined

  private readonly activeExecutionIds = new Set<string>()

  private reconcileTimer: ReturnType<typeof setTimeout> | undefined = undefined

  private reconcileInFlight = false

  private scheduleReconcile(): void {
    if (this.reconcileTimer !== undefined) return
    this.reconcileTimer = setTimeout(() => {
      this.reconcileTimer = undefined
      void this.reconcileRunningTasks()
    }, this.deps.reconcileDebounceMs ?? 350)
  }

  private async reconcileRunningTasks(): Promise<void> {
    if (this.reconcileInFlight) return
    this.reconcileInFlight = true
    try {
      type Settled = Extract<ExecutionEvent, { kind: 'settled' }>
      const events: Array<{ taskId: string; event: Settled }> = []
      for (const task of this.tasks) {
        if (task.runState !== 'running') continue
        const execution = task.executions[task.executions.length - 1]
        if (execution !== undefined && this.activeExecutionIds.has(execution.id)) continue
        const event = await this.deps.exec.reconcile(task)
        if (event !== undefined && event.kind === 'settled') events.push({ taskId: task.id, event })
      }
      if (events.length === 0) return
      let changed = false
      for (const { taskId, event } of events) {
        const task = this.tasks.find(candidate => candidate.id === taskId)
        if (task === undefined) continue
        const next = settleExecution(task, event.executionId, event.outcome, this.now(), event.error)
        if (next === task) continue
        this.tasks = this.tasks.map(candidate => candidate.id === taskId ? next : candidate)
        changed = true
      }
      if (changed) this.persistAndNotify()
    } finally {
      this.reconcileInFlight = false
    }
  }

  private persistAndNotify(): void {
    this.deps.store.save({ categories: this.categories, tasks: this.tasks })
    this.notify()
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn()
  }
}

/** Record which session ran an execution (once the execution service reports it). */
function attachSessionId(
  task: TaskRecord,
  executionId: string,
  sessionId: string,
  now: number,
): TaskRecord {
  return {
    ...task,
    updatedAt: now,
    executions: task.executions.map(execution =>
      execution.id === executionId ? { ...execution, sessionId } : execution),
  }
}
