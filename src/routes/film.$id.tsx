import { createFileRoute } from '@tanstack/react-router'
import { Film } from '../views/Film'

export const Route = createFileRoute('/film/$id')({ component: Film })
