import { createFileRoute } from '@tanstack/react-router'
import { Films } from '../views/Films'

export const Route = createFileRoute('/films')({ component: Films })
