export const uid = () => crypto.randomUUID().slice(0, 8)

/** Remplace l'élément `id` d'une liste par sa version modifiée. */
export function patchById<T extends { id: string }>(list: T[], id: string, patch: Partial<T>): T[] {
  return list.map((item) => (item.id === id ? { ...item, ...patch } : item))
}
