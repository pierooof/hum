import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, Navigate } from 'react-router'
import type { UserDto } from '@hum/shared'
import { Logo } from '../components/status.tsx'
import { Plate, Strings, type HumString } from '../components/Strings.tsx'
import { ThemeToggle } from '../components/ThemeToggle.tsx'
import { Turnstile } from '../components/Turnstile.tsx'
import { Button, Field, fieldErrors, FormError, LanguageSelect, linkClass } from '../components/ui.tsx'
import { useI18n } from '../i18n/index.tsx'
import { api, endSession, useMe, useRegistration } from '../lib/api.ts'

/** Five sites at different speeds and one that stopped answering, as the legend explains. */
const SAMPLE: HumString[] = [70, 420, null, 140, 900, 230].map((latencyMs) => ({ state: latencyMs === null ? 'DOWN' : 'UP', latencyMs }))

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { t, locale } = useI18n()
  const client = useQueryClient()
  const me = useMe()
  const registering = mode === 'register'
  const options = useRegistration().data
  const siteKey = options?.turnstileSiteKey
  const enter = (user: UserDto) => {
    // A demo visitor who signs up must not see the demo's cached data.
    if (me.data) endSession()
    client.setQueryData(['me'], user)
  }
  const submit = useMutation({
    mutationFn: (data: FormData) => api<UserDto>('POST', `/auth/${mode}`, { ...Object.fromEntries(data), ...(registering && { locale }) }),
    onSuccess: enter,
  })
  const demo = useMutation({ mutationFn: () => api<UserDto>('POST', '/auth/demo'), onSuccess: enter })
  const errors = fieldErrors(submit.error)
  if (me.data && !(registering && me.data.demo)) return <Navigate to="/" replace />
  const title = registering ? t.auth.registerTitle : t.auth.loginTitle

  return (
    <main className="grid min-h-dvh max-lg:content-start lg:grid-cols-[1.25fr_1fr]">
      <title>{`${title} | Hum`}</title>
      <Plate state="UP" className="flex flex-col rounded-none! max-lg:pb-6">
        <header className="flex h-16 items-center px-4 sm:px-8 lg:h-20"><Logo /></header>
        <p className="display max-w-3xl px-4 pt-4 pb-0 text-[28px] leading-8 sm:px-8 sm:text-5xl sm:leading-[1.05] lg:pt-[6vh] lg:pb-8 lg:text-[min(3.7vw,6.6vh)]">{t.auth.pitch}</p>
        <div className="mt-6 lg:mt-auto"><Strings strings={SAMPLE} className="h-3 lg:h-[6.5vh]" /></div>
        <p className="px-4 pt-5 pb-8 text-sm text-soft max-lg:sr-only sm:px-8">{t.monitors.legend}</p>
      </Plate>
      <div className="flex flex-col px-4 pb-16 sm:px-8">
        <div className="flex h-16 items-center justify-end gap-2 lg:h-20"><LanguageSelect /><ThemeToggle /></div>
        <div className="m-auto w-full max-w-sm">
          <h1 className="display mb-8 text-[32px] leading-10">{title}</h1>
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
            {/* Each token works once, so every attempt gets a new widget. */}
            {registering && siteKey && <Turnstile key={submit.submittedAt} siteKey={siteKey} />}
            <FormError error={submit.error} fields={['name', 'email', 'password']} />
            <Button type="submit" variant="primary" className="w-full" disabled={submit.isPending}>
              {registering ? t.auth.register : t.auth.login}
            </Button>
          </form>
          {!registering && options?.demo && (
            <div className="mt-3 space-y-2">
              <Button className="w-full" onClick={() => demo.mutate()} disabled={demo.isPending} aria-describedby="demo-hint">{t.auth.demo}</Button>
              <p id="demo-hint" className="text-[13px] leading-5 text-muted">{t.auth.demoHint}</p>
              <FormError error={demo.error} />
            </div>
          )}
          {registering && <p className="mt-4 text-[13px] leading-5 text-muted">{t.auth.noRecovery}</p>}
          <p className="mt-8 border-t border-line pt-5">
            <Link to={registering ? '/login' : '/register'} className={`text-soft ${linkClass}`}>
              {registering ? t.auth.toLogin : t.auth.toRegister}
            </Link>
          </p>
        </div>
      </div>
    </main>
  )
}
