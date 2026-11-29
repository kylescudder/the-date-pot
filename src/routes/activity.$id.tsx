import { createFileRoute } from '@tanstack/react-router'
import { Activity } from '../views/Activity'

export const Route = createFileRoute('/activity/$id')({ component: Activity })
