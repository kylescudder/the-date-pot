import { createFileRoute } from '@tanstack/react-router'
import { Beer } from '../views/Beer'

export const Route = createFileRoute('/beer/$id')({ component: Beer })
