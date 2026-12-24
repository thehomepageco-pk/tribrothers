import { api } from '@/api/client'

const TTL_MS = 30_000
const store = new Map<string, { at: number; data: unknown }>()
const inflight = new Map<string, Promise<unknown>>()

export function peekListCache<T>(key: string): T | undefined {
  const hit = store.get(key)
  if (!hit) return undefined
  if (Date.now() - hit.at > TTL_MS) {
    store.delete(key)
    return undefined
  }
  return hit.data as T
}

export function rememberListCache(key: string, data: unknown) {
  store.set(key, { at: Date.now(), data })
}

export function clearListCache() {
  store.clear()
  inflight.clear()
}

/** Share one in-flight GET and keep the last result so returning to a page can paint immediately. */
export async function cachedApi<T>(path: string): Promise<T> {
  const pending = inflight.get(path)
  if (pending) return pending as Promise<T>
  const request = api<T>(path)
    .then((data) => {
      rememberListCache(path, data)
      inflight.delete(path)
      return data
    })
    .catch((err) => {
      inflight.delete(path)
      throw err
    })
  inflight.set(path, request)
  return request
}
