import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { FormEvent, ReactNode } from 'react'
import type { UserDto } from '@hum/shared'
import { Button, Field, fieldErrors, FormError, LanguageSelect, PageHeader } from '../components/ui.tsx'
import { useI18n } from '../i18n/index.tsx'
import { api, endSession, useMe } from '../lib/api.ts'

function Section({ title, onSubmit, children }: { title: string; onSubmit: (event: FormEvent<HTMLFormElement>) => void; children: ReactNode }) {
  return (
    <section className="grid gap-x-10 gap-y-5 p-5 sm:p-8 md:grid-cols-[14rem_minmax(0,26rem)]">
      <h2 className="display text-xl">{title}</h2>
      <form noValidate className="space-y-5" onSubmit={onSubmit}>{children}</form>
    </section>
  )
}

export default function AccountPage() {
  const { t } = useI18n()
  const client = useQueryClient()
  const user = useMe().data!
  const profile = useMutation({
    mutationFn: (body: { name?: string; locale?: string }) => api<UserDto>('PATCH', '/me', body),
    onSuccess: (saved) => client.setQueryData(['me'], saved),
  })
  const password = useMutation({ mutationFn: (data: FormData) => api('PUT', '/me/password', Object.fromEntries(data)) })
  const remove = useMutation({ mutationFn: (data: FormData) => api('DELETE', '/me', Object.fromEntries(data)), onSuccess: endSession })

  return (
    <>
      <title>{`${t.account.title} | Hum`}</title>
      <PageHeader title={t.account.title} />
      <div className="panel divide-y divide-line">
        <Section
          title={t.account.profile}
          onSubmit={(event) => {
            event.preventDefault()
            profile.mutate({ name: String(new FormData(event.currentTarget).get('name')) })
          }}
        >
          <p className="text-sm text-soft">{user.email}</p>
          <Field label={t.auth.name} error={fieldErrors(profile.error).name}>
            {(props) => <input {...props} name="name" autoComplete="name" defaultValue={user.name} />}
          </Field>
          <div className="flex items-center justify-between gap-4">
            <span className="text-sm font-medium text-soft">{t.common.language}</span>
            <LanguageSelect className="border border-edge" onChange={(locale) => user.demo || profile.mutate({ locale })} />
          </div>
          <FormError error={profile.error} fields={['name']} />
          <div className="flex items-center gap-4">
            <Button type="submit" disabled={profile.isPending}>{t.common.save}</Button>
            <p role="status" className="text-sm text-soft">{profile.isSuccess && t.common.saved}</p>
          </div>
        </Section>

        <Section
          title={t.account.password}
          onSubmit={(event) => {
            event.preventDefault()
            const form = event.currentTarget
            password.mutate(new FormData(form), { onSuccess: () => form.reset() })
          }}
        >
          <Field label={t.account.current} error={fieldErrors(password.error).currentPassword}>
            {(props) => <input {...props} name="currentPassword" type="password" autoComplete="current-password" />}
          </Field>
          <Field label={t.account.next} hint={t.auth.passwordHint} error={fieldErrors(password.error).newPassword}>
            {(props) => <input {...props} name="newPassword" type="password" autoComplete="new-password" />}
          </Field>
          <FormError error={password.error} fields={['currentPassword', 'newPassword']} />
          <div className="flex flex-wrap items-center gap-4">
            <Button type="submit" disabled={password.isPending}>{t.account.change}</Button>
            <p role="status" className="text-sm text-soft">{password.isSuccess && t.account.changed}</p>
          </div>
        </Section>

        <Section
          title={t.account.dangerTitle}
          onSubmit={(event) => {
            event.preventDefault()
            remove.mutate(new FormData(event.currentTarget))
          }}
        >
          <p className="text-soft">{t.account.dangerText}</p>
          <Field label={t.account.confirm} error={fieldErrors(remove.error).password}>
            {(props) => <input {...props} name="password" type="password" autoComplete="current-password" />}
          </Field>
          <FormError error={remove.error} fields={['password']} />
          <Button type="submit" variant="danger" disabled={remove.isPending}>{t.account.delete}</Button>
        </Section>
      </div>
    </>
  )
}
