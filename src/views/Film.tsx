import { getRouteApi } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import AddFilm from '@/components/film/AddFilm'
import PageState from '@/components/shared/PageState'
import { formKey } from '@/lib/form-key'
import { useTRPC } from '@/lib/trpc'

const routeApi = getRouteApi('/film/$id')

export function Film() {
  const { id } = routeApi.useParams()
  const trpc = useTRPC()
  const film = useQuery(trpc.film.get.queryOptions(id))
  const directors = useQuery(trpc.lookups.directors.queryOptions())
  const genres = useQuery(trpc.lookups.genres.queryOptions())
  const platforms = useQuery(trpc.lookups.platforms.queryOptions())
  return (
    <PageState queries={[film, directors, genres, platforms]} what='that film'>
      {() => (
        <AddFilm
          key={formKey(id, [film, directors, genres, platforms])}
          film={film.data!}
          directorList={directors.data!}
          genreList={genres.data!}
          platformList={platforms.data!}
        />
      )}
    </PageState>
  )
}
