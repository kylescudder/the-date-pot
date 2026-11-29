import { createFileRoute, redirect } from '@tanstack/react-router'
import { getAuthConfig } from '@/lib/auth-config'
import { closedSignUpRedirect } from '@/lib/auth/sign-up'
import { AuthPage } from '../views/AuthPage'

export const Route = createFileRoute('/auth/$path')({
  // Better Auth UI reads `redirectTo` itself and passes it through safeAppPath.
  validateSearch: (search: Record<string, unknown>): { redirectTo?: string } =>
    typeof search.redirectTo === 'string'
      ? { redirectTo: search.redirectTo }
      : {},
  // With sign-up closed (AUTH_ALLOWED_EMAILS set), the sign-up page is
  // sign-in instead. Other auth pages skip the extra settings request.
  beforeLoad: async ({ params, search }) => {
    if (params.path !== 'sign-up') return
    const { signUpOpen } = await getAuthConfig()
    const path = closedSignUpRedirect(params.path, signUpOpen)
    if (path)
      throw redirect({
        to: '/auth/$path',
        params: { path },
        search,
        replace: true
      })
  },
  component: AuthPage
})
