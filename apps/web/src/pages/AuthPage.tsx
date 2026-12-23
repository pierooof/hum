import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, Navigate } from 'react-router'
import type { UserDto } from '@statusly/shared'
import { Logo } from '../components/status.tsx'
import { Button, Field, fieldErrors, FormError, LanguageSelect } from '../components/ui.tsx'
import { useI18n } from '../i18n/index.tsx'
import { api, useMe } from '../lib/api.ts'

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { t, locale } = useI18n()
  const client = useQueryClient()
  const me = useMe()
  const registering = mode === 'register'
  const submit = useMutation({
    mutationFn: (data: FormData) => api<UserDto>('POST', `/auth/${mode}`, { ...Object.fromEntries(data), ...(registering && { locale }) }),
    onSuccess: (user) => client.setQueryData(['me'], user),
  })
  const errors = fieldErrors(submit.error)
  if (me.data) return <Navigate to="/" replace />
  const title = registering ? t.auth.registerTitle : t.auth.loginTitle

  return (
    <div className="flex min-h-dvh flex-col">
      <title>{`${title} | Statusly`}</title>
      <header className="flex h-16 items-center justify-between px-4 sm:px-6">
        <Logo />
        <LanguageSelect />
      </header>
      <main className="grid flex-1 place-items-center px-4 pt-6 pb-24">
        <div className="w-full max-w-sm">
          <h1 className="text-[28px] leading-9 font-medium tracking-[-0.01em]">{title}</h1>
          <p className="mt-2 mb-8 text-soft">{t.auth.pitch}</p>
          <form
            noValidate
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault()
              submit.mutate(new FormData(event.currentTarget))
            }}
          >
            {registering && (
              <Field label={t.auth.name} error={errors.name}>
                {(props) => <input {...props} name="name" autoComplete="name" />}
              </Field>
            )}
            <Field label={t.auth.email} error={errors.email}>
              {(props) => <input {...props} name="email" type="email" autoComplete="email" />}
            </Field>
            <Field label={t.auth.password} error={errors.password} {...(registering && { hint: t.auth.passwordHint })}>
              {(props) => <input {...props} name="password" type="password" autoComplete={registering ? 'new-password' : 'current-password'} />}
            </Field>
            <FormError error={submit.error} fields={['name', 'email', 'password']} />
            <Button type="submit" variant="primary" className="w-full" disabled={submit.isPending}>
              {registering ? t.auth.register : t.auth.login}
            </Button>
          </form>
          {registering && <p className="mt-4 text-[13px] leading-5 text-muted">{t.auth.noRecovery}</p>}
          <p className="mt-8 border-t border-line pt-5 text-sm">
            <Link to={registering ? '/login' : '/register'} className="text-soft underline decoration-edge underline-offset-4 transition-colors hover:text-ink">
              {registering ? t.auth.toLogin : t.auth.toRegister}
            </Link>
          </p>
        </div>
      </main>
    </div>
  )
}
