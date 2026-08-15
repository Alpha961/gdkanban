/**
 * 分类管理弹窗：新建 / 重命名 / 删除分类。
 * 删除分类时其任务自动归入「未分类」（controller.deleteCategory 处理）。
 */
import { useEffect, useState } from 'react'
import type { BoardController } from '../../core/controller.ts'
import type { Category } from '../../core/tasks.ts'
import { t } from '../locales.ts'
import css from '../board.module.css'
import { ConfirmDialog } from './ConfirmDialog.tsx'

export function CategoryManagerModal({ controller, onClose }: { controller: BoardController; onClose: () => void }) {
  const [snapshot, setSnapshot] = useState(controller.getSnapshot())
  useEffect(
    () => controller.subscribe(() => setSnapshot(controller.getSnapshot())),
    [controller],
  )
  const [newName, setNewName] = useState('')
  const [editingId, setEditingId] = useState<string | undefined>(undefined)
  const [editingName, setEditingName] = useState('')
  const [deleting, setDeleting] = useState<Category | undefined>(undefined)

  const categories = [...snapshot.categories].sort((a, b) => a.order - b.order)

  const add = (): void => {
    if (controller.createCategory({ name: newName }) !== undefined) setNewName('')
  }

  const startRename = (category: Category): void => {
    setEditingId(category.id)
    setEditingName(category.name)
  }

  const commitRename = (id: string): void => {
    if (controller.renameCategory(id, editingName)) setEditingId(undefined)
  }

  return (
    <div className={css.modalBackdrop} onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <div className={css.modal} role="dialog" aria-label={t('board.manageCategory')}>
        <h2 className={css.modalTitle}>{t('board.manageCategory')}</h2>

        <ul className={css.categoryList}>
          {categories.length === 0 && <li className={css.categoryEmpty}>{t('category.uncategorized')}</li>}
          {categories.map(category => (
            <li key={category.id} className={css.categoryRow}>
              {editingId === category.id ? (
                <input
                  className={css.input}
                  value={editingName}
                  autoFocus
                  onChange={event => { setEditingName(event.target.value) }}
                  onBlur={() => { commitRename(category.id) }}
                  onKeyDown={event => { if (event.key === 'Enter') commitRename(category.id) }}
                />
              ) : (
                <span className={css.categoryName}>{category.name}</span>
              )}
              <span className={css.categoryActions}>
                {editingId === category.id ? (
                  <button type="button" className={css.linkButton} onClick={() => { commitRename(category.id) }}>
                    {t('category.add')}
                  </button>
                ) : (
                  <button type="button" className={css.linkButton} onClick={() => { startRename(category) }}>
                    {t('category.rename')}
                  </button>
                )}
                <button type="button" className={css.linkButton} data-danger onClick={() => { setDeleting(category) }}>
                  {t('category.delete')}
                </button>
              </span>
            </li>
          ))}
        </ul>

        <div className={css.fieldRow}>
          <input
            className={css.input}
            value={newName}
            placeholder={t('category.namePlaceholder')}
            onChange={event => { setNewName(event.target.value) }}
            onKeyDown={event => { if (event.key === 'Enter') add() }}
          />
          <button type="button" className={css.primaryButton} onClick={add}>
            {t('category.add')}
          </button>
        </div>

        <footer className={css.modalFooter}>
          <button type="button" className={css.ghostButton} onClick={onClose}>
            {t('new.cancel')}
          </button>
        </footer>
      </div>

      {deleting !== undefined && (
        <ConfirmDialog
          title={t('category.deleteTitle')}
          message={t('category.deleteConfirm', { name: deleting.name })}
          confirmLabel={t('category.delete')}
          danger
          onCancel={() => { setDeleting(undefined) }}
          onConfirm={() => {
            controller.deleteCategory(deleting.id)
            setDeleting(undefined)
          }}
        />
      )}
    </div>
  )
}
