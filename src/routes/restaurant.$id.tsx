import { createFileRoute } from '@tanstack/react-router'
import { Restaurant } from '../views/Restaurant'

export const Route = createFileRoute('/restaurant/$id')({
  component: Restaurant
})
