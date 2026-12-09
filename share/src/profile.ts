const NAME_KEY = "sourisboard.share.name";
export const MAX_NAME_LENGTH = 40;

export function normalizeName(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
}

export function getStoredName(): string {
  try {
    return normalizeName(localStorage.getItem(NAME_KEY) ?? "");
  } catch {
    return "";
  }
}

export function storeName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, normalizeName(name));
  } catch {
    return;
  }
}
