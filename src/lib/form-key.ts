// The key a detail page gives its form, so the form is drawn from the server
// exactly twice at most: from whatever was cached when the page opened, then
// once more when those queries have been fetched again since. After that the
// key stays the same, so later fetches (coming back to the tab, a rating or
// note saved on its own, a save of the form itself) never redraw the form
// and never replace what someone is typing. A save sends everything the form
// shows, so the form already matches the server afterwards.
export function formKey(
  id: string,
  queries: { isFetchedAfterMount: boolean }[]
) {
  const fresh = queries.every((query) => query.isFetchedAfterMount)
  return `${id}:${fresh ? 'fresh' : 'cached'}`
}
