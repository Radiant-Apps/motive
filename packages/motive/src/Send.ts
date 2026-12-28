export function to<const A = undefined>(key: string, input?: A) {
  return Object.freeze({ key, input })
}
