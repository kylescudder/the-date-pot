import { createRootRoute } from '@tanstack/react-router'
import { getAuthConfig } from '@/lib/auth-config'
import '@/styles/globals.css'
import '@fontsource-variable/source-code-pro'
import '@fontsource-variable/inter'
import { RootComponent, RootDocument } from '../views/RootLayout'

const description =
  'A collection of films to watch, places to eat, things to do, coffee shops to rate and vinyls to buy with your loved one. This project is subject to change on a whim if I (and my loved ones) decide we want to change it.'

const icon = (size: number, rel = 'icon') => ({
  rel,
  href: `/assets/maskable_icon_x${size}.png`,
  type: 'image/png',
  sizes: `${size}x${size}`
})

export const Route = createRootRoute({
  // Public auth settings (whether sign-up is open), read at runtime.
  loader: () => getAuthConfig(),
  head: () => ({
    meta: [
      { charSet: 'UTF-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1.0' },
      { name: 'theme-color', content: '#877EFF' },
      { name: 'description', content: description },
      { name: 'application-name', content: 'The Date Pot' },
      { name: 'apple-mobile-web-app-capable', content: 'yes' },
      { name: 'apple-mobile-web-app-title', content: 'The Date Pot' },
      { name: 'format-detection', content: 'telephone=no' },
      { property: 'og:type', content: 'website' },
      { property: 'og:site_name', content: 'The Date Pot' },
      { property: 'og:title', content: 'The Date Pot' },
      { property: 'og:description', content: description },
      { title: 'The Date Pot' }
    ],
    links: [
      { rel: 'manifest', href: '/manifest.json' },
      ...[48, 72, 96, 128].map((size) => icon(size)),
      ...[192, 384, 512].map((size) => icon(size, 'apple-touch-icon'))
    ]
  }),
  component: RootComponent,
  shellComponent: RootDocument,
  notFoundComponent: () => (
    <div className='flex min-h-full flex-col items-center justify-center gap-2 p-6'>
      <h1 className='text-2xl font-black'>This page could not be found.</h1>
      <a className='text-primary underline' href='/'>
        Back to the pot
      </a>
    </div>
  )
})
