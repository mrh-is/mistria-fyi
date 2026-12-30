export const readStored = (storage: Storage, key: string): unknown => {
  const json = storage.getItem(key);
  if (json === null) {
    throw new Error(`Expected storage to contain ${key}`);
  }
  return JSON.parse(json);
};
