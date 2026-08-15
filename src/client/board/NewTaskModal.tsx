/**
 * 新建任务弹窗：标题 + 描述 + 执行 Prompt + 分类 + 工作区。
 * 通过 controller 创建（立即持久化）。分类与工作区均为可选。
 */
import { useState } from 'react'
import type { BoardController } from '../../core/controller.ts'
import { t } from '../locales.ts'
import css from '../board.module.css'

/** New-task form overlay. */
export function NewTaskModal({ controller, onClose }: { controller: BoardController; onClose: () => void }) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [prompt, setPrompt] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [workspaceId, setWorkspaceId] = useState('')
  const [error, setError] = useState<string | undefined>(undefined)

  const categories = controller.getSnapshot().categories
  const workspaces = controller.getWorkspaces()

  const submit = (): void => {
    const workspace = workspaces.find(candidate => candidate.workspaceId === workspaceId)
    const task = controller.createTask({
      title,
      description,
      prompt,
      categoryId: categoryId === '' ? null : categoryId,
      workspaceId: workspaceId === '' ? null : workspaceId,
      workspaceTitle: workspace?.title,
    })
    if (task === undefined) {
      setError(t('new.required'))
      return
    }
    onClose()
  }

  return (
    <div className={css.modalBackdrop} onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <form
        className={css.modal}
        role="dialog"
        aria-label={t('board.new')}
        onSubmit={event => { event.preventDefault(); submit() }}
      >
        <h2 className={css.modalTitle}>{t('board.new')}</h2>

        <label className={css.field}>
          <span className={css.fieldLabel}>{t('new.title')}</span>
          <input
            className={css.input}
            value={title}
            autoFocus
            placeholder={t('new.titlePlaceholder')}
            onChange={event => { setTitle(event.target.value); setError(undefined) }}
          />
        </label>

        <label className={css.field}>
          <span className={css.fieldLabel}>{t('new.description')}</span>
          <textarea
            className={css.input}
            rows={3}
            value={description}
            placeholder={t('new.descriptionPlaceholder')}
            onChange={event => { setDescription(event.target.value) }}
          />
        </label>

        <label className={css.field}>
          <span className={css.fieldLabel}>{t('new.prompt')}</span>
          <textarea
            className={css.input}
            rows={4}
            value={prompt}
            placeholder={t('new.promptPlaceholder')}
            onChange={event => { setPrompt(event.target.value) }}
          />
        </label>

        <div className={css.fieldRow}>
          <label className={css.field}>
            <span className={css.fieldLabel}>{t('new.category')}</span>
            <select
              className={css.select}
              value={categoryId}
              onChange={event => { setCategoryId(event.target.value) }}
            >
              <option value="">{t('category.uncategorized')}</option>
              {categories.map(category => (
                <option key={category.id} value={category.id}>{category.name}</option>
              ))}
            </select>
          </label>

          <label className={css.field}>
            <span className={css.fieldLabel}>{t('new.workspace')}</span>
            <select
              className={css.select}
              value={workspaceId}
              onChange={event => { setWorkspaceId(event.target.value) }}
            >
              <option value="">{t('workspace.unbound')}</option>
              {workspaces.map(workspace => (
                <option key={workspace.workspaceId} value={workspace.workspaceId}>
                  {workspace.title ?? workspace.workspaceId}
                </option>
              ))}
            </select>
          </label>
        </div>

        {error !== undefined && <p className={css.formError}>{error}</p>}

        <footer className={css.modalFooter}>
          <button type="button" className={css.ghostButton} onClick={onClose}>
            {t('new.cancel')}
          </button>
          <button type="submit" className={css.primaryButton}>
            {t('new.submit')}
          </button>
        </footer>
      </form>
    </div>
  )
}
