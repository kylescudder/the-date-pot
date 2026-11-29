import { createFileRoute } from '@tanstack/react-router'
import { Vinyl } from '../views/Vinyl'

export const Route = createFileRoute('/vinyl/$id')({ component: Vinyl })
