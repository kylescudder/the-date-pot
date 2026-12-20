import { getRouteApi } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import AddActivity from '@/components/activity/AddActivity'
import PageState from '@/components/shared/PageState'
import { formKey } from '@/lib/form-key'
import { useTRPC } from '@/lib/trpc'

const routeApi = getRouteApi('/activity/$id')

export function Activity() {
  const { id } = routeApi.useParams()
  const trpc = useTRPC()
  const activity = useQuery(trpc.activity.get.queryOptions(id))
  const expenses = useQuery(trpc.lookups.expenses.queryOptions())
  const address = activity.data?.address ?? ''
  const longLat = useQuery({
    ...trpc.maps.lookup.queryOptions(address),
    enabled: !!address
  })
  return (
    <PageState
      queries={[activity, expenses, ...(address ? [longLat] : [])]}
      what='that activity'
    >
      {() => (
        <AddActivity
          key={formKey(id, [activity, expenses])}
          activity={activity.data!}
          expenseList={expenses.data!}
          longLat={longLat.data ?? []}
        />
      )}
    </PageState>
  )
}
