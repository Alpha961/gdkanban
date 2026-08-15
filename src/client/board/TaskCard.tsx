/**
 * 任务卡片：点击打开详情（不直接执行）。Memo 化：仅当自己的任务记录变化时重渲染。
 */
import { memo } from 'react'
import type { TaskRecord } from '../../core/tasks.ts'
import { executionLabel } from '../../core/tasks.ts'
import { t, type TaskBoardKey } from '../locales.ts'
import css from '../board.module.css'

/** Compact relative/absolute time label. */
export function formatTime(ms: number): string {
  const date = new Date(ms)
  const now = Date.now()
  const minutes = Math.floor((now - ms) / 60000)
  if (minutes < 1) return t('time.justNow')
  if (minutes < 60) return `${minutes}m`
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** Run-state → locale key. */
const RUN_STATE_KEY: Record<TaskRecord['runState'], TaskBoardKey> = {
  idle: 'runState.idle',
  running: 'runState.running',
  done: 'runState.done',
  failed: 'runState.failed',
}

/** One card in a group/column. */
function TaskCardInner({ task, categoryName, onClick }: {
  task: TaskRecord
  categoryName?: string
  onClick: () => void
}) {
  const latest = task.executions[task.executions.length - 1]
  const runs = task.executions.length
  return (
    <button
      type="button"
      className={css.card}
      data-runstate={task.runState}
      onClick={onClick}
      title={task.description !== '' ? task.description : task.title}
    >
      <span className={css.cardTitle}>{task.title}</span>
      {task.description !== '' && <span className={css.cardExcerpt}>{task.description}</span>}
      <span className={css.cardTags}>
        {categoryName !== undefined && <span className={css.cardTag}>{categoryName}</span>}
        {task.workspaceTitle !== undefined && <span className={css.cardTag} data-tag="workspace">{task.workspaceTitle}</span>}
        <span className={css.runStateTag} data-runstate={task.runState}>{t(RUN_STATE_KEY[task.runState])}</span>
      </span>
      <span className={css.cardMeta}>
        <span className={css.cardTime}>{t('board.updated')} {formatTime(task.updatedAt)}</span>
        {task.schedule?.enabled === true && (
          <span
            className={css.cardSchedule}
            title={task.schedule.nextRunAt !== undefined
              ? `${t('card.scheduled')} · ${new Date(task.schedule.nextRunAt).toLocaleString()}`
              : t('card.scheduled')}
          >
            {t('card.scheduled')}
          </span>
        )}
        {latest !== undefined && (
          <span className={css.cardRun} data-result={latest.result}>
            {runs} {t('board.runs')}
          </span>
        )}
        {latest?.sessionId !== undefined && (
          <span className={css.cardSession} title={latest.sessionId}>⌁</span>
        )}
        {task.runState === 'running' && <span className={css.cardSpinner} aria-hidden="true" />}
      </span>
      {latest !== undefined && executionLabel(latest) === 'running' && (
        <span className={css.cardRunningLabel}>{t('detail.result.running')}…</span>
      )}
    </button>
  )
}

/** Memoized card: re-renders only when the card's own task record changes. */
export const TaskCard = memo(TaskCardInner)
