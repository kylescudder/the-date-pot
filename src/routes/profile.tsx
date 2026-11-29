import { createFileRoute } from '@tanstack/react-router'
import { ProfilePage } from '../views/ProfilePage'

export const Route = createFileRoute('/profile')({ component: ProfilePage })
