/**
 * Ledger-store tests: localStorage backend round-trips, corrupt-document
 * handling, invalid-row dropping, category validation, and the in-memory backend.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  InMemoryLedgerStore, LocalStorageLedgerStore, isCategory, parseLedger,
  type StorageChangeEvent, type StorageEvents,
} from '../src/core/store.ts'
import { createCategory, createTask, withSchedule, type Ledger } from '../src/core/tasks.ts'

/** A tiny in-memory Storage stand-in (localStorage shape). */
class FakeStorage implements Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  private map = new Map<string, string>()
  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
  removeItem(key: string): void {
    this.map.delete(key)
  }
}

function sampleLedger(): Ledger {
  return {
    categories: [createCategory({ name: '工作' }, 1, 'c-1', 0)],
    tasks: [
      createTask({ title: 'A', description: 'd', prompt: 'p', categoryId: 'c-1' }, 1, 't-1'),
      createTask({ title: 'B', description: '', prompt: '' }, 2, 't-2'),
    ],
  }
}

const EMPTY: Ledger = { categories: [], tasks: [] }

describe('LocalStorageLedgerStore', () => {
  it('round-trips a ledger through storage', () => {
    const storage = new FakeStorage()
    const store = new LocalStorageLedgerStore('k', storage)
    expect(store.load()).toEqual(EMPTY)
    store.save(sampleLedger())
    expect(store.load()).toEqual(sampleLedger())
  })

  it('persists under the configured key with a JSON document', () => {
    const storage = new FakeStorage()
    const store = new LocalStorageLedgerStore('gdkanban.ledger.v1', storage)
    store.save(sampleLedger())
    expect(storage.getItem('gdkanban.ledger.v1')).toBe(JSON.stringify(sampleLedger()))
  })

  it('clears the document on clear()', () => {
    const storage = new FakeStorage()
    const store = new LocalStorageLedgerStore('k', storage)
    store.save(sampleLedger())
    store.clear()
    expect(store.load()).toEqual(EMPTY)
  })

  it('tolerates storage absence (no storage, no throw)', () => {
    const store = new LocalStorageLedgerStore('k', undefined)
    expect(store.load()).toEqual(EMPTY)
    store.save(sampleLedger())
    expect(store.load()).toEqual(EMPTY)
  })

  it('tolerates throwing storage reads/writes without breaking the board', () => {
    const broken: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = {
      getItem: () => { throw new Error('quota') },
      setItem: () => { throw new Error('quota') },
      removeItem: () => { throw new Error('quota') },
    }
    const store = new LocalStorageLedgerStore('k', broken)
    expect(store.load()).toEqual(EMPTY)
    expect(() => store.save(sampleLedger())).not.toThrow()
  })
})

/** A controllable stand-in for the browser storage-event target. */
class FakeEvents implements StorageEvents {
  listeners = new Set<(event: StorageChangeEvent) => void>()
  addEventListener(_type: 'storage', listener: (event: StorageChangeEvent) => void): void {
    this.listeners.add(listener)
  }
  removeEventListener(_type: 'storage', listener: (event: StorageChangeEvent) => void): void {
    this.listeners.delete(listener)
  }
  fire(key: string | null): void {
    for (const listener of [...this.listeners]) listener({ key })
  }
}

describe('LocalStorageLedgerStore.subscribeExternal', () => {
  it('notifies only for its own key (or a full storage clear)', () => {
    const storage = new FakeStorage()
    const events = new FakeEvents()
    const store = new LocalStorageLedgerStore('gdkanban.ledger.v1', storage, events)
    const listener = vi.fn()
    store.subscribeExternal(listener)
    events.fire('some.other.key')
    expect(listener).not.toHaveBeenCalled()
    events.fire('gdkanban.ledger.v1')
    expect(listener).toHaveBeenCalledTimes(1)
    events.fire(null)
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('unsubscribes and stops notifying', () => {
    const events = new FakeEvents()
    const store = new LocalStorageLedgerStore('k', new FakeStorage(), events)
    const listener = vi.fn()
    const unsubscribe = store.subscribeExternal(listener)
    unsubscribe()
    events.fire('k')
    expect(listener).not.toHaveBeenCalled()
  })

  it('no-ops when no storage-event target exists (non-browser runtime)', () => {
    const store = new LocalStorageLedgerStore('k', new FakeStorage(), undefined)
    const listener = vi.fn()
    const unsubscribe = store.subscribeExternal(listener)
    expect(() => unsubscribe()).not.toThrow()
    expect(listener).not.toHaveBeenCalled()
  })
})

describe('parseLedger', () => {
  it('returns an empty ledger for absent documents', () => {
    expect(parseLedger(null)).toEqual(EMPTY)
  })

  it('returns an empty ledger for invalid JSON or non-object documents', () => {
    expect(parseLedger('not json')).toEqual(EMPTY)
    expect(parseLedger('[1,2,3]')).toEqual(EMPTY)
  })

  it('drops invalid rows and keeps valid ones', () => {
    const valid = createTask({ title: 'ok', description: '', prompt: '' }, 1, 't-1')
    const doc = {
      categories: [
        { id: 'c-1', name: '工作', order: 0, createdAt: 1 },
        { id: 'bad' },
      ],
      tasks: [
        valid,
        { id: 't-2' },
        { ...valid, id: 't-3', runState: 'weird' },
        null,
        'nope',
      ],
    }
    const parsed = parseLedger(JSON.stringify(doc))
    expect(parsed.categories).toHaveLength(1)
    expect(parsed.categories[0].id).toBe('c-1')
    expect(parsed.tasks).toHaveLength(2)
    expect(parsed.tasks[0].id).toBe('t-1')
    expect(parsed.tasks[1].id).toBe('t-3')
    expect(parsed.tasks[1].runState).toBe('idle') // unknown → normalized
  })

  it('normalizes unknown run-state to idle and defaults category/workspace to null', () => {
    const valid = createTask({ title: 'ok', description: '', prompt: '' }, 1, 't-1')
    const doc = {
      tasks: [{ ...valid, runState: 'bogus' }],
    }
    const parsed = parseLedger(JSON.stringify(doc))
    expect(parsed.tasks[0].runState).toBe('idle')
    expect(parsed.tasks[0].categoryId).toBeNull()
    expect(parsed.tasks[0].workspaceId).toBeNull()
  })

  it('drops a task whose category/workspace field is not a string or null', () => {
    const valid = createTask({ title: 'ok', description: '', prompt: '' }, 1, 't-1')
    const doc = {
      tasks: [
        { ...valid, categoryId: 3 },
        { ...valid, workspaceId: 7 },
        valid,
      ],
    }
    const parsed = parseLedger(JSON.stringify(doc))
    expect(parsed.tasks).toHaveLength(1)
    expect(parsed.tasks[0].id).toBe('t-1')
  })
})

describe('isCategory', () => {
  it('validates category shape strictly', () => {
    expect(isCategory(createCategory({ name: '工作' }, 1, 'c-1', 0))).toBe(true)
    expect(isCategory({ id: 'c-1', name: '工作', order: 0, createdAt: 1, color: '#fff' })).toBe(true)
    expect(isCategory({ id: 'c-1', name: '工作' })).toBe(false)
    expect(isCategory({ id: '', name: '工作', order: 0, createdAt: 1 })).toBe(false)
    expect(isCategory(null)).toBe(false)
    expect(isCategory('x')).toBe(false)
  })
})

describe('InMemoryLedgerStore', () => {
  it('stores and clones records (no shared mutation)', () => {
    const store = new InMemoryLedgerStore()
    store.save(sampleLedger())
    const loaded = store.load()
    expect(loaded).toEqual(sampleLedger())
    loaded.tasks[0].title = 'mutated'
    expect(store.load().tasks[0].title).toBe('A')
    store.clear()
    expect(store.load()).toEqual(EMPTY)
  })
})

describe('schedule persistence', () => {
  it('round-trips a task with a schedule rule through storage', () => {
    const storage = new FakeStorage()
    const store = new LocalStorageLedgerStore('k', storage)
    const task = withSchedule(
      createTask({ title: 'A', description: '', prompt: '' }, 1, 't-1'),
      { enabled: true, cron: '0 9 * * *', nextRunAt: 100, lastTriggeredAt: 50 },
      2,
    )
    store.save({ categories: [], tasks: [task] })
    expect(store.load().tasks[0].schedule).toEqual({
      enabled: true, cron: '0 9 * * *', nextRunAt: 100, lastTriggeredAt: 50,
    })
  })

  it('repairs a malformed schedule instead of dropping the task row', () => {
    const valid = createTask({ title: 'ok', description: '', prompt: '' }, 1, 't-1')
    const doc = {
      tasks: [
        { ...valid, id: 't-1', schedule: { enabled: 'yes', cron: '0 9 * * *', nextRunAt: 'soon', lastTriggeredAt: 5 } },
        { ...valid, id: 't-2', schedule: { enabled: true, cron: '   ' } },
        { ...valid, id: 't-3', schedule: 'nope' },
        { ...valid, id: 't-4', schedule: { enabled: true, cron: 'not a cron' } },
      ],
    }
    const parsed = parseLedger(JSON.stringify(doc))
    expect(parsed.tasks).toHaveLength(4)
    expect(parsed.tasks[0].schedule).toEqual({
      enabled: false, cron: '0 9 * * *', nextRunAt: undefined, lastTriggeredAt: 5,
    })
    expect(parsed.tasks[1].schedule).toBeUndefined()
    expect(parsed.tasks[2].schedule).toBeUndefined()
    expect(parsed.tasks[3].schedule).toBeUndefined()
  })

  it('drops a schedule whose cron is malformed instead of accepting it', () => {
    const valid = createTask({ title: 'ok', description: '', prompt: '' }, 1, 't-1')
    const doc = {
      tasks: [
        { ...valid, id: 't-1', schedule: { enabled: true, cron: '0 9 * * *' } },
        { ...valid, id: 't-2', schedule: { enabled: true, cron: '* * * *' } },
        { ...valid, id: 't-3', schedule: { enabled: true, cron: '99 99 99 99 99' } },
      ],
    }
    const parsed = parseLedger(JSON.stringify(doc))
    expect(parsed.tasks[0].schedule).toEqual({ enabled: true, cron: '0 9 * * *', nextRunAt: undefined, lastTriggeredAt: undefined })
    expect(parsed.tasks[1].schedule).toBeUndefined()
    expect(parsed.tasks[2].schedule).toBeUndefined()
  })
})
