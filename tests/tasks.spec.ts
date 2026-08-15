/**
 * Pure task-domain tests: creation, run-state transitions, category, execution settlement.
 */
import { describe, expect, it } from 'vitest'
import {
  createCategory,
  createTask,
  detachCategoryFromTasks,
  executionLabel,
  settleExecution,
  startExecution,
  withCategory,
  withCategoryName,
  withRunState,
  withSchedule,
} from '../src/core/tasks.ts'

const NOW = 1_700_000_000_000

function sampleTask() {
  return createTask(
    { title: '  修复登录页样式  ', description: '按钮颜色不对', prompt: '请修复登录页按钮的样式问题' },
    NOW,
    'task-1',
  )
}

describe('createTask', () => {
  it('trims inputs, defaults to idle, and records timestamps', () => {
    const task = sampleTask()
    expect(task.title).toBe('修复登录页样式')
    expect(task.description).toBe('按钮颜色不对')
    expect(task.prompt).toBe('请修复登录页按钮的样式问题')
    expect(task.runState).toBe('idle')
    expect(task.categoryId).toBeNull()
    expect(task.workspaceId).toBeNull()
    expect(task.createdAt).toBe(NOW)
    expect(task.updatedAt).toBe(NOW)
    expect(task.executions).toEqual([])
  })

  it('binds category and workspace when provided', () => {
    const task = createTask(
      { title: 'x', description: '', prompt: '', categoryId: 'cat-1', workspaceId: 'ws-1', workspaceTitle: 'My Proj' },
      NOW,
      'task-2',
    )
    expect(task.categoryId).toBe('cat-1')
    expect(task.workspaceId).toBe('ws-1')
    expect(task.workspaceTitle).toBe('My Proj')
  })
})

describe('run-state transitions', () => {
  it('withRunState bumps updatedAt and swaps the run-state', () => {
    const moved = withRunState(sampleTask(), 'done', NOW + 1)
    expect(moved.runState).toBe('done')
    expect(moved.updatedAt).toBe(NOW + 1)
  })

  it('withCategory moves a task into a category (null = 未分类)', () => {
    const categorized = withCategory(sampleTask(), 'cat-1', NOW + 1)
    expect(categorized.categoryId).toBe('cat-1')
    expect(categorized.updatedAt).toBe(NOW + 1)
    expect(withCategory(categorized, null, NOW + 2).categoryId).toBeNull()
  })

  it('startExecution moves to running and appends an open execution', () => {
    const { task, execution } = startExecution(sampleTask(), NOW + 5, 'exec-1')
    expect(task.runState).toBe('running')
    expect(task.executions).toHaveLength(1)
    expect(execution.id).toBe('exec-1')
    expect(execution.startedAt).toBe(NOW + 5)
    expect(execution.endedAt).toBeUndefined()
    expect(execution.result).toBeUndefined()
    expect(task.updatedAt).toBe(NOW + 5)
  })
})

describe('category', () => {
  it('creates a category with trimmed name and order', () => {
    const category = createCategory({ name: '  工作  ', color: '#ff0000' }, NOW, 'c1', 3)
    expect(category.name).toBe('工作')
    expect(category.color).toBe('#ff0000')
    expect(category.order).toBe(3)
  })

  it('renames and recolors a category', () => {
    const category = createCategory({ name: '工作' }, NOW, 'c1', 0)
    expect(withCategoryName(category, '学习').name).toBe('学习')
    expect(withCategoryName(category, '  x  ').name).toBe('x')
  })

  it('detaches a removed category from its tasks (归入未分类)', () => {
    const t1 = withCategory(sampleTask(), 'cat-1', NOW)
    const t2 = withCategory(createTask({ title: 'b', description: '', prompt: '' }, NOW, 'task-2'), 'cat-2', NOW)
    const detached = detachCategoryFromTasks([t1, t2], 'cat-1', NOW + 1)
    expect(detached[0].categoryId).toBeNull()
    expect(detached[0].updatedAt).toBe(NOW + 1)
    expect(detached[1].categoryId).toBe('cat-2') // untouched
  })
})

describe('settleExecution', () => {
  it('settles a run as done on success', () => {
    const { task } = startExecution(sampleTask(), NOW, 'exec-1')
    const settled = settleExecution(task, 'exec-1', 'succeeded', NOW + 10, undefined)
    expect(settled.runState).toBe('done')
    expect(settled.executions[0].endedAt).toBe(NOW + 10)
    expect(settled.executions[0].result).toBe('succeeded')
    expect(settled.executions[0].error).toBeUndefined()
  })

  it('settles a run as failed on failure', () => {
    const { task } = startExecution(sampleTask(), NOW, 'exec-1')
    const settled = settleExecution(task, 'exec-1', 'failed', NOW + 10, 'boom')
    expect(settled.runState).toBe('failed')
    expect(settled.executions[0].result).toBe('failed')
    expect(settled.executions[0].error).toBe('boom')
  })

  it('cancelled runs return a running task to idle', () => {
    const { task } = startExecution(sampleTask(), NOW, 'exec-1')
    const settled = settleExecution(task, 'exec-1', 'cancelled', NOW + 10, 'interrupted')
    expect(settled.runState).toBe('idle')
    expect(settled.executions[0].result).toBe('cancelled')
  })

  it('is a no-op for unknown or already-settled executions', () => {
    const { task } = startExecution(sampleTask(), NOW, 'exec-1')
    expect(settleExecution(task, 'nope', 'succeeded', NOW + 1, undefined)).toBe(task)
    const settled = settleExecution(task, 'exec-1', 'succeeded', NOW + 1, undefined)
    const again = settleExecution(settled, 'exec-1', 'failed', NOW + 2, 'late')
    expect(again.executions[0].result).toBe('succeeded')
    expect(again.executions[0].endedAt).toBe(NOW + 1)
  })

  it('keeps sibling executions intact', () => {
    let task = sampleTask()
    task = startExecution(task, NOW, 'exec-1').task
    const second = startExecution(task, NOW + 1, 'exec-2')
    const settled = settleExecution(second.task, 'exec-2', 'succeeded', NOW + 2, undefined)
    expect(settled.executions).toHaveLength(2)
    expect(settled.executions[0].result).toBeUndefined()
    expect(settled.executions[1].result).toBe('succeeded')
  })
})

describe('executionLabel', () => {
  it('describes open and settled runs', () => {
    const { execution } = startExecution(sampleTask(), NOW, 'e1')
    expect(executionLabel(execution)).toBe('running')
    expect(executionLabel({ ...execution, endedAt: NOW, result: 'succeeded' })).toBe('succeeded')
    expect(executionLabel({ ...execution, endedAt: NOW, result: 'failed' })).toBe('failed')
    expect(executionLabel({ ...execution, endedAt: NOW, result: 'cancelled' })).toBe('cancelled')
  })
})

describe('withSchedule', () => {
  it('creates a schedule rule on a task without one and bumps updatedAt', () => {
    const task = sampleTask()
    const scheduled = withSchedule(task, { enabled: true, cron: '0 9 * * *', nextRunAt: NOW + 100 }, NOW + 1)
    expect(scheduled.schedule).toEqual({ enabled: true, cron: '0 9 * * *', nextRunAt: NOW + 100, lastTriggeredAt: undefined })
    expect(scheduled.updatedAt).toBe(NOW + 1)
    expect(task.schedule).toBeUndefined()
  })

  it('merges partial patches and keeps untouched schedule fields', () => {
    const task = withSchedule(sampleTask(), { enabled: true, cron: '0 9 * * *', nextRunAt: NOW + 100, lastTriggeredAt: NOW }, NOW)
    const rolled = withSchedule(task, { nextRunAt: NOW + 200 }, NOW + 2)
    expect(rolled.schedule).toEqual({ enabled: true, cron: '0 9 * * *', nextRunAt: NOW + 200, lastTriggeredAt: NOW })
  })

  it('keeps executions and other task fields intact', () => {
    const { task } = startExecution(sampleTask(), NOW, 'exec-1')
    const scheduled = withSchedule(task, { enabled: false, cron: '*/10 * * * *' }, NOW + 1)
    expect(scheduled.executions).toHaveLength(1)
    expect(scheduled.runState).toBe('running')
  })

  it('explicit undefined clears a field (disarming nextRunAt)', () => {
    const task = withSchedule(sampleTask(), { enabled: true, cron: '0 9 * * *', nextRunAt: NOW + 100 }, NOW)
    const cleared = withSchedule(task, { nextRunAt: undefined }, NOW + 1)
    expect(cleared.schedule?.enabled).toBe(true)
    expect(cleared.schedule?.cron).toBe('0 9 * * *')
    expect(cleared.schedule?.nextRunAt).toBeUndefined()
  })
})
