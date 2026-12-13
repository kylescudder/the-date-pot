export type option = {
  value: string
  label: string
}

// MultiSelector in `single` mode reports its choice as a one-item array, while
// a saved record's value arrives as a plain id. The server takes one id.
export const selectedValue = (value: string | string[] | null | undefined) =>
  (Array.isArray(value) ? value[0] : value) ?? ''
