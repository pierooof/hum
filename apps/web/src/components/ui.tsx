import { useEffect, useId, useRef, type ComponentProps, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Link } from 'react-router'
import { ApiFailure } from '../lib/api.ts'
import { useI18n } from '../i18n/index.tsx'
import { Plate, Strings } from './Strings.tsx'

const buttonStyles = {
  primary: 'bg-action text-on-action hover:bg-action-hover',
  secondary: 'border border-edge text-ink hover:bg-raised',
  quiet: 'text-soft hover:bg-raised hover:text-ink',
  danger: 'border border-down/50 text-down hover:bg-down/10',
}

export function buttonClass(variant: keyof typeof buttonStyles = 'secondary') {
  return `inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-control px-3 text-sm sm:px-4 font-medium transition-[color,background-color,border-color,scale] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${buttonStyles[variant]}`
}

export function Button({ variant, className = '', ...props }: ComponentProps<'button'> & { variant?: keyof typeof buttonStyles }) {
  return <button type="button" className={`${buttonClass(variant)} ${className}`} {...props} />
}

export const linkClass = 'underline decoration-edge underline-offset-4 transition-colors hover:text-ink'

export const inputClass =
  'h-10 w-full rounded-control border border-edge bg-surface px-3 text-base text-ink transition-colors placeholder:text-muted hover:border-ink aria-invalid:border-down'

interface FieldProps {
  label: string
  hint?: string
  error?: string | undefined
  children: (props: { id: string; 'aria-invalid': boolean; 'aria-describedby': string | undefined; className: string }) => ReactNode
}

export function Field({ label, hint, error, children }: FieldProps) {
  const { t } = useI18n()
  const id = useId()
  const note = error ? (t.codes[error] ?? t.codes.INVALID) : hint
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-soft">
        {label}
      </label>
      {children({ id, 'aria-invalid': !!error, 'aria-describedby': note ? `${id}-note` : undefined, className: inputClass })}
      {note && (
        <p id={`${id}-note`} className={`mt-1.5 text-[13px] leading-5 ${error ? 'text-down' : 'text-muted'}`}>
          {note}
        </p>
      )}
    </div>
  )
}

/** Failure that belongs to no visible field. */
export function FormError({ error, fields = [] }: { error: unknown; fields?: string[] }) {
  const { t } = useI18n()
  if (!error) return null
  if (error instanceof ApiFailure && Object.keys(error.fields).some((field) => fields.includes(field))) return null
  const code = error instanceof ApiFailure ? error.code : 'UNKNOWN'
  return (
    <p role="alert" className="text-sm text-down">
      {t.codes[code] ?? t.codes.UNKNOWN}
      {code === 'DEMO_READ_ONLY' && <>. <Link to="/register" className={linkClass}>{t.auth.toRegister}</Link></>}
    </p>
  )
}

export const fieldErrors = (error: unknown): Record<string, string> => (error instanceof ApiFailure ? error.fields : {})

/** Mount it to open it. The native element supplies focus trapping, Escape and inertness. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { t } = useI18n()
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      className="panel m-auto w-[min(30rem,calc(100vw-2rem))] p-6 text-ink"
    >
      <div className="mb-5 flex items-center justify-between gap-4">
        <h2 id={titleId} className="display text-xl">
          {title}
        </h2>
        <button type="button" onClick={onClose} aria-label={t.common.close} className="-mr-2 grid size-9 place-items-center rounded-control text-muted transition-colors hover:bg-raised hover:text-ink">
          <X size={18} strokeWidth={1.5} aria-hidden />
        </button>
      </div>
      {children}
    </dialog>
  )
}

interface ConfirmProps { title: string; text: string; pending: boolean; error: unknown; onConfirm: () => void; onClose: () => void }
export function ConfirmDelete({ title, text, pending, error, onConfirm, onClose }: ConfirmProps) {
  const { t } = useI18n()
  return (
    <Dialog title={title} onClose={onClose}>
      <p className="mb-6 text-soft">{text}</p>
      <FormError error={error} />
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="quiet" onClick={onClose}>{t.common.cancel}</Button>
        <Button variant="danger" onClick={onConfirm} disabled={pending}>{t.common.remove}</Button>
      </div>
    </Dialog>
  )
}

export function PageHeader({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <h1 className="display text-[32px] leading-10 sm:text-[40px] sm:leading-12">{title}</h1>
      {children}
    </header>
  )
}

export function Empty({ title, text, heading: Heading = 'h2', broken = false, children }: { title: string; text?: string; heading?: 'h1' | 'h2'; broken?: boolean; children?: ReactNode }) {
  return (
    <Plate state="PENDING">
      <div className="px-5 pt-8 sm:px-8">
        <Heading className="display max-w-2xl text-2xl leading-8 sm:text-[32px] sm:leading-10">{title}</Heading>
        {text && <p className="mt-3 max-w-md text-soft">{text}</p>}
        {children && <div className="mt-6 flex">{children}</div>}
      </div>
      <div className="py-8"><Strings strings={[{ state: broken ? 'DOWN' : 'PENDING', latencyMs: null }]} /></div>
    </Plate>
  )
}

interface QueryLike { isPending: boolean; isError: boolean; data: unknown; refetch: () => unknown }
/** Loading and failure states for a section. Stale data stays visible if a refresh fails. */
export function QueryState({ query, children }: { query: QueryLike; children: ReactNode }) {
  const { t } = useI18n()
  if (query.isPending) return <p role="status" className="py-16 text-center text-muted">{t.common.loading}</p>
  if (query.isError && query.data === undefined) {
    return (
      <Empty title={t.common.failed}>
        <Button onClick={() => query.refetch()}>{t.common.retry}</Button>
      </Empty>
    )
  }
  return children
}

export function LanguageSelect({ className = '', onChange }: { className?: string; onChange?: (locale: 'en' | 'es') => void }) {
  const { t, locale, setLocale } = useI18n()
  return (
    <select
      aria-label={t.common.language}
      value={locale}
      onChange={(event) => {
        const next = event.target.value as 'en' | 'es'
        setLocale(next)
        onChange?.(next)
      }}
      className={`h-9 rounded-control bg-transparent px-2 text-sm text-soft transition-colors hover:text-ink [&>option]:bg-surface ${className}`}
    >
      <option value="en">English</option>
      <option value="es">Español</option>
    </select>
  )
}
