// The server refuses blank or over-long names (src/server/routers/shared.ts);
// say so under the field before sending anything.
export const requiredText = (label: string) => ({
  validate: (value: unknown) =>
    String(value ?? '').trim() !== '' || `${label} is required`,
  maxLength: { value: 300, message: `${label} is too long` }
})
