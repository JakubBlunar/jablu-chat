import { InlineAlert } from '@/components/ui/InlineAlert'
import { resetPasswordSchema } from '@chat/shared'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'
import { Button, Input } from '@/components/ui'
import { AuthLayout } from '../components/layout/AuthLayout'
import { api } from '../lib/api'
import { authFormErrorMessage } from '../lib/authFormError'

export function ResetPasswordPage() {
  const { t } = useTranslation('auth')
  const [searchParams] = useSearchParams()
  const token = useMemo(() => searchParams.get('token') ?? '', [searchParams])

  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const tokenInvalid = !token.trim()

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setSuccess(null)

    if (tokenInvalid) {
      setError(t('invalidOrMissingResetLink'))
      return
    }

    const combined = resetPasswordSchema.safeParse({ token, password })
    if (!combined.success) {
      const issue = combined.error.issues[0]
      setError(issue?.path[0] === 'password' ? t('passwordMinLength') : t('invalidInput'))
      return
    }

    if (password !== confirmPassword) {
      setError(t('passwordsMismatch'))
      return
    }

    setIsSubmitting(true)
    try {
      await api.resetPassword(token, password)
      setSuccess(t('passwordResetSuccess'))
    } catch (err) {
      setError(authFormErrorMessage(err, t))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AuthLayout>
      <h2 className="mb-2 text-xl font-semibold text-white">{t('newPasswordTitle')}</h2>
      <p className="mb-6 text-sm text-gray-400">{t('newPasswordDescription')}</p>

      {tokenInvalid ? (
        <InlineAlert variant="error" prominent className="mb-4" role="alert">
          {t('invalidResetLink')}
        </InlineAlert>
      ) : null}

      {success ? (
        <div className="space-y-4">
          <InlineAlert variant="success" prominent role="status">
            {success}
          </InlineAlert>
          <Link
            to="/login"
            className="block w-full rounded-md bg-primary py-2.5 text-center text-sm font-semibold text-primary-text transition hover:bg-primary-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface-dark"
          >
            {t('goToLogin')}
          </Link>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {error ? (
            <InlineAlert variant="error" prominent role="alert">
              {error}
            </InlineAlert>
          ) : null}

          <Input
            id="password"
            label={t('newPasswordTitle')}
            name="password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={tokenInvalid}
            className="disabled:cursor-not-allowed"
            placeholder={t('passwordMinPlaceholder')}
            required
          />

          <Input
            id="confirmPassword"
            label={t('confirmPassword')}
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            disabled={tokenInvalid}
            className="disabled:cursor-not-allowed"
            placeholder={t('confirmPasswordPlaceholder')}
            required
          />

          <Button
            variant="primary"
            size="lg"
            type="submit"
            fullWidth
            className="mt-2"
            disabled={isSubmitting || tokenInvalid}
            loading={isSubmitting}
          >
            {isSubmitting ? t('resetting') : t('resetPassword')}
          </Button>
        </form>
      )}

      <p className="mt-6 text-center text-sm">
        <Link
          to="/login"
          className="font-medium text-primary hover:underline focus:outline-none focus-visible:underline"
        >
          {t('logInLink')}
        </Link>
      </p>
    </AuthLayout>
  )
}
