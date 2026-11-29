import { createFileRoute } from '@tanstack/react-router'
import { Beers } from '../views/Beers'

export const Route = createFileRoute('/beers')({ component: Beers })
