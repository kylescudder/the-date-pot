import { createFileRoute } from '@tanstack/react-router'
import { Activities } from '../views/Activities'

export const Route = createFileRoute('/activities')({ component: Activities })
