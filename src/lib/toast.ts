import { toast } from 'sonner'

export const successToast = (name: string) => toast(`${name} updated! 🥳`)
export const archiveToast = (name: string) => toast(`${name} archived 📦`)
export const deleteToast = (name: string) => toast(`${name} deleted 🗑️`)

// The tRPC error code, when the server answered; none when the request never
// reached it (offline, timed out, aborted).
function errorCode(error: unknown) {
  const data = (error as { data?: { code?: unknown } } | null)?.data
  return typeof data?.code === 'string' ? data.code : undefined
}

export function failureMessage(error: unknown) {
  switch (errorCode(error)) {
    case 'BAD_REQUEST':
      return 'That wasn’t saved: check the details and try again.'
    case 'UNAUTHORIZED':
      return 'Your session has ended. Sign in again to save changes.'
    case 'FORBIDDEN':
    case 'NOT_FOUND':
      return 'That wasn’t saved: it no longer exists in your pot.'
    default:
      return 'That wasn’t saved. Check your connection and try again.'
  }
}

export const failureToast = (error: unknown) =>
  toast.error(failureMessage(error))
