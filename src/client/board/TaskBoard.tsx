/**
 * 搞定看板主视图：分组列表（默认）/ 看板（可选）双视图，分类 + 工作区 tag 筛选，
 * 以及分类管理入口。卡片点击打开详情（不直接执行）。
 */
import { memo, useCallback, useEffect, useState } from 'react'
import { selectedTaskOf, type BoardController } from '../../core/controller.ts'
import type { TaskRecord } from '../../core/tasks.ts'
import { t } from '../locales.ts'
import css from '../board.module.css'
import { CategoryManagerModal } from './CategoryManagerModal.tsx'
import { NewTaskModal } from './NewTaskModal.tsx'
import { TaskCard } from './TaskCard.tsx'
import { TaskDetail } from './TaskDetail.tsx'

type ViewMode = 'list' | 'kanban'

/** Case-insensitive title/description match. */
function matchesFilter(task: TaskRecord, filter: string): boolean {
  if (filter.trim() === '') return true
  const needle = filter.trim().toLowerCase()
  return task.title.toLowerCase().includes(needle) || task.description.toLowerCase().includes(needle)
}

/** Memoized per-card adapter. */
const MemoTaskCard = memo(function MemoTaskCard({ task, categoryName, onOpen }: {
  task: TaskRecord
  categoryName?: string
  onOpen: (id: string) => void
}) {
  const onClick = useCallback(() => { onOpen(task.id) }, [task.id, onOpen])
  return <TaskCard task={task} categoryName={categoryName} onClick={onClick} />
})

/** One grouping: a category (or the built-in 未分类 bucket). */
interface Group {
  id: string | null
  name: string
  color?: string
  tasks: TaskRecord[]
}

/** Board component; subscribes to the controller snapshot. */
export function TaskBoard({ controller }: { controller: BoardController }) {
  const [snapshot, setSnapshot] = useState(controller.getSnapshot())
  useEffect(
    () => controller.subscribe(() => setSnapshot(controller.getSnapshot())),
    [controller],
  )
  const [filter, setFilter] = useState('')
  const [filterCategoryId, setFilterCategoryId] = useState('')
  const [filterWorkspaceId, setFilterWorkspaceId] = useState('')
  const [view, setView] = useState<ViewMode>('list')
  const [showNew, setShowNew] = useState(false)
  const [showCategories, setShowCategories] = useState(false)

  const selected = selectedTaskOf(snapshot)
  const workspaces = controller.getWorkspaces()
  const categories = [...snapshot.categories].sort((a, b) => a.order - b.order)

  const visible = snapshot.tasks.filter(task => {
    if (!matchesFilter(task, filter)) return false
    if (filterCategoryId !== '' && task.categoryId !== filterCategoryId) return false
    if (filterWorkspaceId !== '' && task.workspaceId !== filterWorkspaceId) return false
    return true
  })

  const groups: Group[] = [
    ...categories.map(category => ({
      id: category.id,
      name: category.name,
      color: category.color,
      tasks: visible.filter(task => task.categoryId === category.id),
    })),
    {
      id: null,
      name: t('category.uncategorized'),
      tasks: visible.filter(task => task.categoryId === null),
    },
  ]

  const openTask = useCallback((id: string): void => { controller.openTask(id) }, [controller])

  const header = (
    <header className={css.boardHeader}>
      <h2 className={css.boardTitle}>{t('board.title')}</h2>
      <input
        className={css.search}
        type="search"
        placeholder={t('board.search')}
        value={filter}
        onChange={event => { setFilter(event.target.value) }}
        aria-label={t('board.search')}
      />
      <select
        className={css.select}
        value={filterCategoryId}
        aria-label={t('board.filterCategory')}
        onChange={event => { setFilterCategoryId(event.target.value) }}
      >
        <option value="">{t('board.filterCategory')} · {t('board.filterAll')}</option>
        {categories.map(category => (
          <option key={category.id} value={category.id}>{category.name}</option>
        ))}
      </select>
      <select
        className={css.select}
        value={filterWorkspaceId}
        aria-label={t('board.filterWorkspace')}
        onChange={event => { setFilterWorkspaceId(event.target.value) }}
      >
        <option value="">{t('board.filterWorkspace')} · {t('board.filterAll')}</option>
        {workspaces.map(workspace => (
          <option key={workspace.workspaceId} value={workspace.workspaceId}>
            {workspace.title ?? workspace.workspaceId}
          </option>
        ))}
      </select>
      <div className={css.viewToggle} role="group" aria-label={t('board.status')}>
        <button
          type="button"
          className={view === 'list' ? css.viewToggleActive : undefined}
          onClick={() => { setView('list') }}
        >
          {t('board.viewList')}
        </button>
        <button
          type="button"
          className={view === 'kanban' ? css.viewToggleActive : undefined}
          onClick={() => { setView('kanban') }}
        >
          {t('board.viewKanban')}
        </button>
      </div>
      <button type="button" className={css.ghostButton} onClick={() => { setShowCategories(true) }}>
        {t('board.manageCategory')}
      </button>
      <button type="button" className={css.primaryButton} onClick={() => { setShowNew(true) }}>
        + {t('board.new')}
      </button>
      <button type="button" className={css.ghostButton} onClick={() => { controller.closeBoard() }}>
        {t('board.close')}
      </button>
    </header>
  )

  const renderCards = (tasks: TaskRecord[], groupName: string): JSX.Element => (
    <>
      {tasks.map(task => (
        <MemoTaskCard key={task.id} task={task} categoryName={groupName} onOpen={openTask} />
      ))}
    </>
  )

  return (
    <div className={css.board} data-dsh-taskboard-board="">
      {header}

      {snapshot.tasks.length === 0 ? (
        <div className={css.boardEmptyAll}>{t('board.emptyAll')}</div>
      ) : view === 'list' ? (
        <div className={css.groups}>
          {groups.map(group => (
            <section key={group.id ?? '__uncategorized__'} className={css.group}>
              <header className={css.groupHeader}>
                {group.color !== undefined && <span className={css.groupDot} style={{ background: group.color }} aria-hidden="true" />}
                <h3 className={css.groupTitle}>{group.name}</h3>
                <span className={css.groupCount}>{group.tasks.length}</span>
              </header>
              <div className={css.groupCards}>
                {renderCards(group.tasks, group.name)}
                {group.tasks.length === 0 && <div className={css.columnEmpty}>{t('board.empty')}</div>}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className={css.columns} data-count={groups.length}>
          {groups.map(group => (
            <section key={group.id ?? '__uncategorized__'} className={css.column}>
              <header className={css.columnHeader}>
                {group.color !== undefined && <span className={css.statusDot} style={{ background: group.color }} aria-hidden="true" />}
                <h3 className={css.columnTitle}>{group.name}</h3>
                <span className={css.columnCount}>{group.tasks.length}</span>
              </header>
              <div className={css.cards}>
                {renderCards(group.tasks, group.name)}
                {group.tasks.length === 0 && <div className={css.columnEmpty}>{t('board.empty')}</div>}
              </div>
            </section>
          ))}
        </div>
      )}

      {selected !== undefined && (
        <TaskDetail controller={controller} task={selected} />
      )}
      {showNew && (
        <NewTaskModal
          controller={controller}
          onClose={() => { setShowNew(false) }}
        />
      )}
      {showCategories && (
        <CategoryManagerModal
          controller={controller}
          onClose={() => { setShowCategories(false) }}
        />
      )}
    </div>
  )
}
