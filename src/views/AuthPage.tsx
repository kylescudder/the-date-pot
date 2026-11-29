import { getRouteApi } from '@tanstack/react-router'
import { IconHomeHeart } from '@tabler/icons-react'
import { Auth } from '@/components/auth/auth'
import { BetterAuthUIProvider } from '@/components/BetterAuthUIProvider'
import { Toaster } from '@/components/ui/sonner'

const routeApi = getRouteApi('/auth/$path')

export function AuthPage() {
  const { path } = routeApi.useParams()
  return (
    <div className='bg-background text-foreground min-h-dvh px-4 py-8 sm:px-8'>
      <header className='mx-auto flex max-w-sm items-center justify-center'>
        <a
          href='/'
          className='flex items-center gap-2 text-xl font-semibold tracking-tight'
        >
          <IconHomeHeart aria-hidden='true' className='text-primary size-7' />
          The Date Pot
        </a>
      </header>
      <main className='mx-auto mt-8 flex w-full max-w-sm flex-col items-center gap-6 sm:mt-14'>
        <BetterAuthUIProvider>
          <Auth path={path} className='w-full text-left' />
        </BetterAuthUIProvider>
        <p className='text-muted-foreground text-center text-sm'>
          Films, food, coffee, vinyls and days out, planned together.
        </p>
      </main>
      <Toaster />
    </div>
  )
}
