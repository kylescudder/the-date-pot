import { createFileRoute } from '@tanstack/react-router'
import { Coffee } from '../views/Coffee'

export const Route = createFileRoute('/coffee/$id')({ component: Coffee })
