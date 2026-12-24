/** Read a persisted value from browser localStorage. */
export function readPersistedValue(key: string): string | null {
  return localStorage.getItem(key);
}
