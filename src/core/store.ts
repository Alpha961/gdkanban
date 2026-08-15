/**
 * gdkanban 持久化：分类 + 任务账本，localStorage 后端。
 *
 * 与原版 dsh-task-board 的区别：账本结构从 TaskRecord[] 升级为
 * { categories, tasks }（分类是独立实体，与任务一起持久化）；存储 key
 * 改为 gdkanban 自己的版本化 key，避免与原版 dsh.taskBoard.v1 冲突。
 */
import { isValidCron } from './schedule.ts'
import {
  EMPTY_LEDGER,
  isRunState,
  type Category,
  type Ledger,
  type RunState,
  type ScheduleRule,
  type TaskRecord,
} from './tasks.ts'

/** Persistence seam for the category + task ledger. */
export interface LedgerStore {
  /** Read the persisted ledger (empty when nothing is stored yet). */
  load(): Ledger
  /** Persist the whole ledger (replaces the stored document). */
  save(ledger: Ledger): void
  /** Drop the persisted ledger (leaves the in-memory state alone). */
  clear(): void
  /** Subscribe to ledger changes written by ANOTHER tab of the same origin. */
  subscribeExternal?(listener: () => void): () => void
}

/** Storage key for the ledger document (versioned). */
export const DEFAULT_STORAGE_KEY = 'gdkanban.ledger.v1'

/** Structural shape of the storage event fired in sibling tabs (DOM-free). */
export interface StorageChangeEvent {
  key: string | null
}

/** The event-target face the store needs for cross-tab notifications. */
export interface StorageEvents {
  addEventListener(type: 'storage', listener: (event: StorageChangeEvent) => void): void
  removeEventListener(type: 'storage', listener: (event: StorageChangeEvent) => void): void
}

// ===== 分类校验 =====

function isCategoryShape(value: unknown): value is Omit<Category, 'color'> & { color?: unknown } {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  if (typeof record.id !== 'string' || record.id === '') return false
  if (typeof record.name !== 'string') return false
  if (record.color !== undefined && typeof record.color !== 'string') return false
  if (typeof record.order !== 'number') return false
  if (typeof record.createdAt !== 'number') return false
  return true
}

/** A category is valid if it round-trips through the UI. */
export function isCategory(value: unknown): value is Category {
  return isCategoryShape(value)
}

function normalizeCategory(value: unknown): Category | undefined {
  if (!isCategoryShape(value)) return undefined
  return {
    id: value.id,
    name: value.name,
    color: typeof value.color === 'string' ? value.color : undefined,
    order: value.order,
    createdAt: value.createdAt,
  }
}

// ===== 任务校验 =====

/**
 * Structural task check with run-state / category / workspace left
 * unvalidated (see {@link parseLedger}).
 */
function isTaskRecordShape(
  value: unknown,
): value is Omit<TaskRecord, 'runState' | 'categoryId' | 'workspaceId' | 'workspaceTitle' | 'schedule'> & {
  runState?: unknown
  categoryId?: unknown
  workspaceId?: unknown
  workspaceTitle?: unknown
  schedule?: unknown
} {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  if (typeof record.id !== 'string' || record.id === '') return false
  if (typeof record.title !== 'string') return false
  if (typeof record.description !== 'string') return false
  if (typeof record.prompt !== 'string') return false
  if (record.categoryId !== undefined && record.categoryId !== null && typeof record.categoryId !== 'string') return false
  if (record.workspaceId !== undefined && record.workspaceId !== null && typeof record.workspaceId !== 'string') return false
  if (record.workspaceTitle !== undefined && typeof record.workspaceTitle !== 'string') return false
  if (typeof record.createdAt !== 'number') return false
  if (typeof record.updatedAt !== 'number') return false
  if (!Array.isArray(record.executions)) return false
  for (const execution of record.executions) {
    if (typeof execution !== 'object' || execution === null) return false
    const entry = execution as Record<string, unknown>
    if (typeof entry.id !== 'string') return false
    if (entry.sessionId !== undefined && typeof entry.sessionId !== 'string') return false
    if (typeof entry.startedAt !== 'number') return false
    if (entry.endedAt !== undefined && typeof entry.endedAt !== 'number') return false
    if (entry.result !== undefined && entry.result !== 'succeeded' && entry.result !== 'failed' && entry.result !== 'cancelled') return false
    if (entry.error !== undefined && typeof entry.error !== 'string') return false
  }
  return true
}

function normalizeRunState(value: unknown): RunState {
  return isRunState(value) ? value : 'idle'
}

function normalizeCategoryId(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function normalizeWorkspaceId(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

/**
 * Repair a persisted schedule rule: drop rules without a usable cron string.
 */
function normalizeSchedule(schedule: unknown): ScheduleRule | undefined {
  if (typeof schedule !== 'object' || schedule === null) return undefined
  const rule = schedule as Record<string, unknown>
  if (typeof rule.cron !== 'string') return undefined
  if (rule.cron.trim() === '' || !isValidCron(rule.cron)) return undefined
  return {
    enabled: rule.enabled === true,
    cron: rule.cron,
    nextRunAt: typeof rule.nextRunAt === 'number' ? rule.nextRunAt : undefined,
    lastTriggeredAt: typeof rule.lastTriggeredAt === 'number' ? rule.lastTriggeredAt : undefined,
  }
}

// ===== 账本解析 =====

/** Parse + validate a persisted ledger document; invalid rows are dropped/repaired. */
export function parseLedger(raw: string | null): Ledger {
  if (raw === null) return { ...EMPTY_LEDGER }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    console.error('[gdkanban] persisted ledger is not valid JSON; starting empty', error)
    return { ...EMPTY_LEDGER }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    console.error('[gdkanban] persisted ledger is not an object; starting empty')
    return { ...EMPTY_LEDGER }
  }
  const doc = parsed as Record<string, unknown>

  const categories: Category[] = []
  if (Array.isArray(doc.categories)) {
    for (const row of doc.categories) {
      const category = normalizeCategory(row)
      if (category === undefined) {
        console.warn('[gdkanban] dropping invalid category row from persisted ledger', row)
        continue
      }
      categories.push(category)
    }
  }

  const tasks: TaskRecord[] = []
  if (Array.isArray(doc.tasks)) {
    for (const row of doc.tasks) {
      if (!isTaskRecordShape(row)) {
        console.warn('[gdkanban] dropping invalid task row from persisted ledger', row)
        continue
      }
      const task: TaskRecord = {
        id: row.id,
        title: row.title,
        description: row.description,
        prompt: row.prompt,
        categoryId: normalizeCategoryId(row.categoryId),
        runState: normalizeRunState(row.runState),
        workspaceId: normalizeWorkspaceId(row.workspaceId),
        workspaceTitle: typeof row.workspaceTitle === 'string' ? row.workspaceTitle : undefined,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        executions: row.executions.map(execution => ({
          id: execution.id,
          sessionId: execution.sessionId,
          startedAt: execution.startedAt,
          endedAt: execution.endedAt,
          result: execution.result,
          error: execution.error,
        })),
      }
      task.schedule = normalizeSchedule(row.schedule)
      tasks.push(task)
    }
  }

  return { categories, tasks }
}

/** localStorage-backed store (the browser backend). */
export class LocalStorageLedgerStore implements LedgerStore {
  constructor(
    private readonly key: string = DEFAULT_STORAGE_KEY,
    private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined = globalThis.localStorage,
    private readonly events: StorageEvents | undefined = typeof (globalThis as { addEventListener?: unknown }).addEventListener === 'function'
      ? (globalThis as unknown as StorageEvents)
      : undefined,
  ) {}

  load(): Ledger {
    if (this.storage === undefined) return { ...EMPTY_LEDGER }
    try {
      return parseLedger(this.storage.getItem(this.key))
    } catch (error) {
      console.error('[gdkanban] ledger read failed; starting empty', error)
      return { ...EMPTY_LEDGER }
    }
  }

  save(ledger: Ledger): void {
    if (this.storage === undefined) return
    try {
      this.storage.setItem(this.key, JSON.stringify(ledger))
    } catch (error) {
      console.error('[gdkanban] ledger write failed (persistence skipped)', error)
    }
  }

  clear(): void {
    if (this.storage === undefined) return
    try {
      this.storage.removeItem(this.key)
    } catch (error) {
      console.error('[gdkanban] ledger clear failed', error)
    }
  }

  subscribeExternal(listener: () => void): () => void {
    if (this.events === undefined) return () => {}
    const onStorage = (event: StorageChangeEvent): void => {
      if (event.key !== null && event.key !== this.key) return
      listener()
    }
    this.events.addEventListener('storage', onStorage)
    return () => { this.events?.removeEventListener('storage', onStorage) }
  }
}

/** In-memory backend (tests, and a fallback when storage is unavailable). */
export class InMemoryLedgerStore implements LedgerStore {
  private ledger: Ledger = { ...EMPTY_LEDGER }

  load(): Ledger {
    return {
      categories: this.ledger.categories.map(category => ({ ...category })),
      tasks: this.ledger.tasks.map(task => ({ ...task, executions: [...task.executions] })),
    }
  }

  save(ledger: Ledger): void {
    this.ledger = {
      categories: ledger.categories.map(category => ({ ...category })),
      tasks: ledger.tasks.map(task => ({ ...task, executions: [...task.executions] })),
    }
  }

  clear(): void {
    this.ledger = { ...EMPTY_LEDGER }
  }
}
