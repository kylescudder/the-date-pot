import { createFileRoute } from '@tanstack/react-router'
import { Coffees } from '../views/Coffees'

export const Route = createFileRoute('/coffees')({ component: Coffees })
