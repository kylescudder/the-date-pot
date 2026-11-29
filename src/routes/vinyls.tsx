import { createFileRoute } from '@tanstack/react-router'
import { Vinyls } from '../views/Vinyls'

export const Route = createFileRoute('/vinyls')({ component: Vinyls })
