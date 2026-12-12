function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

const existingGlobal = globalThis.localStorage as Storage | undefined;
if (!existingGlobal || typeof existingGlobal.getItem !== "function") {
  const memoryStorage = createMemoryStorage();
  Object.defineProperty(globalThis, "localStorage", {
    value: memoryStorage,
    configurable: true,
    writable: true,
  });
  if (typeof window !== "undefined") {
    const existingWindow = window.localStorage as Storage | undefined;
    if (!existingWindow || typeof existingWindow.getItem !== "function") {
      Object.defineProperty(window, "localStorage", {
        value: memoryStorage,
        configurable: true,
        writable: true,
      });
    }
  }
}
