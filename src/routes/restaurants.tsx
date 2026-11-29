import { createFileRoute } from '@tanstack/react-router'
import { Restaurants } from '../views/Restaurants'

export const Route = createFileRoute('/restaurants')({ component: Restaurants })
