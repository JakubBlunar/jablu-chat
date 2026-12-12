export function serverInitial(name: string | null | undefined) {
  const mark = name?.match(/\p{L}|\p{N}/u)?.[0]
  return mark ? mark.toUpperCase() : '?'
}
