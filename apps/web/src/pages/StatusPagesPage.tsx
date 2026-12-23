import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Plus } from 'lucide-react'
import { useState } from 'react'
import type { MonitorDto, StatusPageDto } from '@hum/shared'
import { Button, buttonClass, ConfirmDelete, Dialog, Empty, Field, fieldErrors, FormError, inputClass, PageHeader, QueryState } from '../components/ui.tsx'
import { useI18n } from '../i18n/index.tsx'
import { api, useMonitors, useStatusPages } from '../lib/api.ts'

interface Entry { monitorId: string; displayName: string; included: boolean }

function entriesFor(monitors: MonitorDto[], page?: StatusPageDto): Entry[] {
  const chosen = (page?.monitors ?? []).map((entry) => ({ ...entry, included: true }))
  const ids = new Set(chosen.map((entry) => entry.monitorId))
  return [...chosen, ...monitors.filter((m) => !ids.has(m.id)).map((m) => ({ monitorId: m.id, displayName: m.name, included: false }))]
}

function Editor({ page, monitors, onClose }: { page?: StatusPageDto | undefined; monitors: MonitorDto[]; onClose: () => void }) {
  const { t } = useI18n()
  const client = useQueryClient()
  const [entries, setEntries] = useState(() => entriesFor(monitors, page))
  const save = useMutation({
    mutationFn: (data: FormData) => {
      const body = {
        title: data.get('title'),
        slug: data.get('slug'),
        description: data.get('description'),
        published: data.has('published'),
        monitors: entries.filter((entry) => entry.included).map(({ monitorId, displayName }) => ({ monitorId, displayName })),
      }
      return page ? api('PUT', `/status-pages/${page.id}`, body) : api('POST', '/status-pages', body)
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['status-pages'] })
      onClose()
    },
  })
  const errors = fieldErrors(save.error)
  const update = (index: number, change: Partial<Entry>) => setEntries(entries.map((entry, i) => (i === index ? { ...entry, ...change } : entry)))
  const move = (index: number, by: 1 | -1) => {
    const next = [...entries]
    ;[next[index], next[index + by]] = [next[index + by]!, next[index]!]
    setEntries(next)
  }
  const moveClass = 'grid size-8 place-items-center rounded-control text-muted transition-colors enabled:hover:bg-raised enabled:hover:text-ink disabled:opacity-30'

  return (
    <Dialog title={page ? page.title : t.pages.add} onClose={onClose}>
      <form
        noValidate
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault()
          save.mutate(new FormData(event.currentTarget))
        }}
      >
        <Field label={t.pages.pageTitle} error={errors.title}>
          {(props) => <input {...props} name="title" autoComplete="off" defaultValue={page?.title} autoFocus />}
        </Field>
        <Field label={t.pages.slug} hint={t.pages.slugHint} error={errors.slug}>
          {(props) => (
            <div className="flex items-center gap-2">
              <span className="figures shrink-0 text-sm text-muted">/s/</span>
              <input {...props} name="slug" autoComplete="off" autoCapitalize="none" spellCheck={false} defaultValue={page?.slug} />
            </div>
          )}
        </Field>
        <Field label={t.pages.description} error={errors.description}>
          {(props) => <textarea {...props} name="description" rows={2} defaultValue={page?.description} className={`${props.className} h-auto resize-y py-2`} />}
        </Field>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-soft">{t.pages.monitors}</legend>
          {entries.length === 0 && <p className="text-sm text-muted">{t.pages.noMonitors}</p>}
          <ul className="space-y-2">
            {entries.map((entry, index) => (
              <li key={entry.monitorId} className="flex items-center gap-2">
                <input type="checkbox" className="size-4 shrink-0 accent-action" checked={entry.included} aria-label={entry.displayName} onChange={(event) => update(index, { included: event.target.checked })} />
                <input className={inputClass} aria-label={`${t.pages.displayName}: ${entry.displayName}`} maxLength={80} value={entry.displayName} disabled={!entry.included} onChange={(event) => update(index, { displayName: event.target.value })} />
                <button type="button" className={moveClass} disabled={index === 0} aria-label={t.pages.moveUp(entry.displayName)} onClick={() => move(index, -1)}><ArrowUp size={16} strokeWidth={1.5} aria-hidden /></button>
                <button type="button" className={moveClass} disabled={index === entries.length - 1} aria-label={t.pages.moveDown(entry.displayName)} onClick={() => move(index, 1)}><ArrowDown size={16} strokeWidth={1.5} aria-hidden /></button>
              </li>
            ))}
          </ul>
        </fieldset>
        <label className="flex items-start gap-3">
          <input type="checkbox" name="published" defaultChecked={page?.published} className="mt-1 size-4 accent-action" />
          <span>
            {t.pages.publish}
            <span className="block text-[13px] text-muted">{t.pages.publishHint}</span>
          </span>
        </label>
        <FormError error={save.error} fields={['title', 'slug', 'description']} />
        <div className="flex justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>{t.common.cancel}</Button>
          <Button variant="primary" type="submit" disabled={save.isPending}>{save.isPending ? t.common.saving : page ? t.common.save : t.pages.create}</Button>
        </div>
      </form>
    </Dialog>
  )
}

export default function StatusPagesPage() {
  const { t } = useI18n()
  const client = useQueryClient()
  const query = useStatusPages()
  const monitors = useMonitors()
  const [editing, setEditing] = useState<StatusPageDto | 'new' | null>(null)
  const [deleting, setDeleting] = useState<StatusPageDto | null>(null)
  const remove = useMutation({
    mutationFn: (id: string) => api('DELETE', `/status-pages/${id}`),
    onSuccess: () => {
      setDeleting(null)
      return client.invalidateQueries({ queryKey: ['status-pages'] })
    },
  })
  const add = (
    <Button variant="primary" onClick={() => setEditing('new')} disabled={!monitors.data}>
      <Plus size={18} strokeWidth={1.5} aria-hidden />
      {t.pages.add}
    </Button>
  )
  return (
    <>
      <title>{`${t.pages.title} | Hum`}</title>
      <PageHeader title={t.pages.title}>{!!query.data?.length && add}</PageHeader>
      <QueryState query={query}>
        {query.data?.length === 0 && <Empty title={t.pages.emptyTitle} text={t.pages.emptyText}>{add}</Empty>}
        <ul className="panel divide-y divide-line empty:hidden">
          {query.data?.map((page) => (
            <li key={page.id} className="flex flex-wrap items-center justify-between gap-4 p-5 sm:px-6">
              <div className="min-w-0">
                <h2 className="truncate text-lg font-semibold">{page.title}</h2>
                <p className="truncate text-sm text-soft">
                  <span className="figures">/s/{page.slug}</span>
                  {`  ·  ${page.published ? t.pages.published : t.pages.draft}  ·  ${t.pages.serviceCount(page.monitors.length)}`}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {page.published && <a href={`/s/${page.slug}`} target="_blank" rel="noreferrer" className={buttonClass()}>{t.pages.view}</a>}
                <Button onClick={() => setEditing(page)} disabled={!monitors.data}>{t.common.edit}</Button>
                <Button variant="danger" onClick={() => setDeleting(page)}>{t.common.remove}</Button>
              </div>
            </li>
          ))}
        </ul>
      </QueryState>
      {editing && <Editor page={editing === 'new' ? undefined : editing} monitors={monitors.data ?? []} onClose={() => setEditing(null)} />}
      {deleting && (
        <ConfirmDelete title={t.pages.deleteTitle} text={t.pages.deleteText} pending={remove.isPending} error={remove.error} onConfirm={() => remove.mutate(deleting.id)} onClose={() => setDeleting(null)} />
      )}
    </>
  )
}
