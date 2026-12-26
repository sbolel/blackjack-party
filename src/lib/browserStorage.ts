type StorageArea = 'localStorage' | 'sessionStorage'

export function readStored<T>(area: StorageArea, key: string): T | undefined {
  try {
    const value = window[area].getItem(key)
    return value === null ? undefined : JSON.parse(value) as T
  } catch {
    return undefined
  }
}

export function writeStored(area: StorageArea, key: string, value: unknown) {
  try {
    if (value === null) window[area].removeItem(key)
    else window[area].setItem(key, JSON.stringify(value))
  } catch {
    // In-memory state remains available when storage is blocked or full.
  }
}
