import { getRouteApi } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import AddRestaurant from '@/components/restaurant/AddRestaurant'
import PageState from '@/components/shared/PageState'
import { formKey } from '@/lib/form-key'
import { useTRPC } from '@/lib/trpc'

const routeApi = getRouteApi('/restaurant/$id')

export function Restaurant() {
  const { id } = routeApi.useParams()
  const trpc = useTRPC()
  const restaurant = useQuery(trpc.restaurant.get.queryOptions(id))
  const cuisines = useQuery(trpc.lookups.cuisines.queryOptions())
  const whens = useQuery(trpc.lookups.whens.queryOptions())
  const address = restaurant.data?.address ?? ''
  const longLat = useQuery({
    ...trpc.maps.lookup.queryOptions(address),
    enabled: !!address
  })
  return (
    <PageState
      queries={[restaurant, cuisines, whens, ...(address ? [longLat] : [])]}
      what='that restaurant'
    >
      {() => (
        <AddRestaurant
          key={formKey(id, [restaurant, cuisines, whens])}
          restaurant={restaurant.data!}
          longLat={longLat.data ?? []}
          cuisineList={cuisines.data!}
          whenList={whens.data!}
        />
      )}
    </PageState>
  )
}
