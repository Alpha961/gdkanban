/**
 * gdkanban 任务看板领域模型：分类（用户自定义）、任务记录、运行态、调度规则，
 * 以及纯状态迁移函数（controller 与测试共享）。
 * Framework-free（无 cordis、无 runtime import），可独立单测。
 *
 * 与原版 dsh-task-board 的核心区别：
 * - 「分类」(Category) 与「运行态」(RunState) 是两个正交维度，拆开原版混在
 *   status 里的「用户组织」与「系统执行态」。
 * - 任务新增 workspaceId 绑定工作区（原版执行时用当前工作区，任务不绑定项目）。
 */

// ===== 分类（用户自定义，决定看板分组/列，可增删改排序换色） =====

export interface Category {
  /** Stable category id (uuid). */
  id: string
  /** Display name, e.g. 工作 / 学习 / 灵感. */
  name: string
  /** Optional accent color (hex). */
  color?: string
  /** Manual display order. */
  order: number
  /** Creation instant (ms epoch). */
  createdAt: number
}

/** Input for creating a category. */
export interface NewCategoryInput {
  name: string
  color?: string
}

// ===== 运行态（真实 session 驱动；用户不手动改 running/done/failed） =====

export type RunState = 'idle' | 'running' | 'done' | 'failed'

export const ALL_RUN_STATES: readonly RunState[] = ['idle', 'running', 'done', 'failed']

/** Brand an unknown string as a run-state; false when it is not one. */
export function isRunState(value: unknown): value is RunState {
  return typeof value === 'string' && (ALL_RUN_STATES as readonly string[]).includes(value)
}

// ===== 执行记录 =====

/**
 * One real execution attempt: the run's own id, the dsh session that ran it
 * (filled once the session is created), and the settled outcome once the
 * session's turn ended.
 */
export interface ExecutionRecord {
  id: string
  sessionId: string | undefined
  startedAt: number
  endedAt: number | undefined
  result: 'succeeded' | 'failed' | 'cancelled' | undefined
  error: string | undefined
}

// ===== 调度规则 =====

export interface ScheduleRule {
  enabled: boolean
  /** 5-field cron expression: `分 时 日 月 周`. */
  cron: string
  nextRunAt: number | undefined
  lastTriggeredAt: number | undefined
}

// ===== 任务记录 =====

export interface TaskRecord {
  id: string
  title: string
  description: string
  /** The prompt sent to dsh when this task is executed. */
  prompt: string
  /** Linked category; null = 未分类. */
  categoryId: string | null
  /** System run-state, driven by real session settlement. */
  runState: RunState
  /** Bound workspace; null = 执行时用当前工作区. */
  workspaceId: string | null
  /** Workspace display-title snapshot (survives rename/removal). */
  workspaceTitle?: string
  createdAt: number
  updatedAt: number
  executions: ExecutionRecord[]
  schedule?: ScheduleRule
}

export interface NewTaskInput {
  title: string
  description: string
  prompt: string
  categoryId?: string | null
  workspaceId?: string | null
  workspaceTitle?: string
}

// ===== 持久化账本（分类 + 任务一起存） =====

export interface Ledger {
  categories: Category[]
  tasks: TaskRecord[]
}

export const EMPTY_LEDGER: Ledger = { categories: [], tasks: [] }

// ===== 分类纯函数 =====

export function createCategory(input: NewCategoryInput, now: number, id: string, order: number): Category {
  return { id, name: input.name.trim(), color: input.color, order, createdAt: now }
}

export function withCategoryName(category: Category, name: string): Category {
  return { ...category, name: name.trim() }
}

export function withCategoryColor(category: Category, color: string | undefined): Category {
  return { ...category, color }
}

/** Re-home tasks of a removed category into 未分类 (categoryId = null). */
export function detachCategoryFromTasks(tasks: readonly TaskRecord[], categoryId: string, now: number): TaskRecord[] {
  return tasks.map(task => task.categoryId === categoryId ? withCategory(task, null, now) : task)
}

// ===== 任务纯函数 =====

export function createTask(input: NewTaskInput, now: number, id: string): TaskRecord {
  return {
    id,
    title: input.title.trim(),
    description: input.description.trim(),
    prompt: input.prompt.trim(),
    categoryId: input.categoryId ?? null,
    runState: 'idle',
    workspaceId: input.workspaceId ?? null,
    workspaceTitle: input.workspaceTitle,
    createdAt: now,
    updatedAt: now,
    executions: [],
  }
}

/** Clone a task with an updated run-state and a fresh updatedAt. */
export function withRunState(task: TaskRecord, runState: RunState, now: number): TaskRecord {
  return { ...task, runState, updatedAt: now }
}

/** Move a task into a category (null = 未分类) with a fresh updatedAt. */
export function withCategory(task: TaskRecord, categoryId: string | null, now: number): TaskRecord {
  return { ...task, categoryId, updatedAt: now }
}

/**
 * Merge a schedule patch into a task's schedule rule (creating it when
 * absent), with a fresh updatedAt.
 */
export function withSchedule(
  task: TaskRecord,
  patch: Partial<ScheduleRule>,
  now: number,
): TaskRecord {
  const current = task.schedule
  const schedule: ScheduleRule = {
    enabled: current?.enabled ?? false,
    cron: current?.cron ?? '',
    nextRunAt: current?.nextRunAt,
    lastTriggeredAt: current?.lastTriggeredAt,
  }
  if ('enabled' in patch) schedule.enabled = patch.enabled ?? false
  if ('cron' in patch) schedule.cron = patch.cron ?? ''
  if ('nextRunAt' in patch) schedule.nextRunAt = patch.nextRunAt
  if ('lastTriggeredAt' in patch) schedule.lastTriggeredAt = patch.lastTriggeredAt
  return { ...task, updatedAt: now, schedule }
}

/** Open a fresh execution: move to 'running' and append a running execution record. */
export function startExecution(
  task: TaskRecord,
  now: number,
  executionId: string,
): { task: TaskRecord; execution: ExecutionRecord } {
  const execution: ExecutionRecord = {
    id: executionId,
    sessionId: undefined,
    startedAt: now,
    endedAt: undefined,
    result: undefined,
    error: undefined,
  }
  return {
    task: { ...task, runState: 'running', updatedAt: now, executions: [...task.executions, execution] },
    execution,
  }
}

/**
 * Settle a running execution: record the outcome and move the task's
 * run-state to done/failed (cancelled returns it to idle). No-op when the
 * execution is not the task's latest or is already settled.
 */
export function settleExecution(
  task: TaskRecord,
  executionId: string,
  outcome: 'succeeded' | 'failed' | 'cancelled',
  now: number,
  error: string | undefined,
): TaskRecord {
  const index = task.executions.findIndex(execution => execution.id === executionId)
  if (index === -1) return task
  const execution = task.executions[index]
  if (execution.endedAt !== undefined) return task
  const settled: ExecutionRecord = { ...execution, endedAt: now, result: outcome, error }
  const executions = [...task.executions]
  executions[index] = settled
  const runState: RunState = outcome === 'succeeded' ? 'done'
    : outcome === 'failed' ? 'failed'
      : task.runState === 'running' ? 'idle' : task.runState
  return { ...task, runState, updatedAt: now, executions }
}

/** A settled-execution summary string for the detail view. */
export function executionLabel(execution: ExecutionRecord): string {
  if (execution.result === 'succeeded') return 'succeeded'
  if (execution.result === 'failed') return 'failed'
  if (execution.result === 'cancelled') return 'cancelled'
  return 'running'
}
