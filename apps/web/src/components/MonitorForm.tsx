import { useMutation, useQueryClient } from '@tanstack/react-query'
import { INTERVALS, METHODS, type MonitorDto } from '@statusly/shared'
import { useI18n } from '../i18n/index.tsx'
import { api } from '../lib/api.ts'
import { Button, Dialog, Field, fieldErrors, FormError } from './ui.tsx'

interface Props { monitor?: MonitorDto; onClose: () => void; onSaved?: (monitor: MonitorDto) => void }

export function MonitorForm({ monitor, onClose, onSaved }: Props) {
  const { t } = useI18n()
  const client = useQueryClient()
  const save = useMutation({
    mutationFn: (data: FormData) => {
      const body = {
        name: data.get('name'),
        url: data.get('url'),
        method: data.get('method'),
        intervalSeconds: Number(data.get('intervalSeconds')),
        timeoutSeconds: Number(data.get('timeoutSeconds')),
      }
      return monitor ? api<MonitorDto>('PATCH', `/monitors/${monitor.id}`, body) : api<MonitorDto>('POST', '/monitors', body)
    },
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: ['monitors'] })
      void client.invalidateQueries({ queryKey: ['incidents'] })
      onSaved?.(saved)
      onClose()
    },
  })
  const errors = fieldErrors(save.error)

  return (
    <Dialog title={monitor ? t.form.editTitle : t.form.addTitle} onClose={onClose}>
      <form
        noValidate
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault()
          save.mutate(new FormData(event.currentTarget))
        }}
      >
        <Field label={t.form.url} hint={t.form.urlHint} error={errors.url}>
          {(props) => <input {...props} name="url" type="url" inputMode="url" autoComplete="off" placeholder="https://example.com" defaultValue={monitor?.url} autoFocus />}
        </Field>
        <Field label={t.form.name} error={errors.name}>
          {(props) => <input {...props} name="name" autoComplete="off" placeholder={t.form.namePlaceholder} defaultValue={monitor?.name} />}
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t.form.interval} error={errors.intervalSeconds}>
            {(props) => (
              <select {...props} name="intervalSeconds" defaultValue={monitor?.intervalSeconds ?? 300}>
                {INTERVALS.map((seconds) => <option key={seconds} value={seconds}>{t.form.minutes(seconds / 60)}</option>)}
              </select>
            )}
          </Field>
          <Field label={t.form.timeout} error={errors.timeoutSeconds}>
            {(props) => <input {...props} name="timeoutSeconds" type="number" min={1} max={30} defaultValue={monitor?.timeoutSeconds ?? 10} />}
          </Field>
        </div>
        <Field label={t.form.method} hint={t.form.methodHint} error={errors.method}>
          {(props) => (
            <select {...props} name="method" defaultValue={monitor?.method ?? 'GET'}>
              {METHODS.map((method) => <option key={method}>{method}</option>)}
            </select>
          )}
        </Field>
        <FormError error={save.error} fields={['url', 'name', 'intervalSeconds', 'timeoutSeconds', 'method']} />
        <div className="flex justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>{t.common.cancel}</Button>
          <Button variant="primary" type="submit" disabled={save.isPending}>
            {save.isPending ? t.common.saving : monitor ? t.common.save : t.form.create}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
