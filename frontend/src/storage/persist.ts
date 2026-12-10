export type StorageStatus = "persisted" | "not-persisted" | "unknown";

/** Whether the browser has promised not to clear this app's data. */
export async function storageStatus(): Promise<StorageStatus> {
  if (!navigator.storage?.persisted) return "unknown";
  return (await navigator.storage.persisted()) ? "persisted" : "not-persisted";
}

/** Ask Chrome to keep the logs even under storage pressure. Asks only when needed. */
export async function requestPersistentStorage(): Promise<StorageStatus> {
  if (!navigator.storage?.persist || !navigator.storage.persisted) return "unknown";
  if (await navigator.storage.persisted()) return "persisted";
  return (await navigator.storage.persist()) ? "persisted" : "not-persisted";
}
