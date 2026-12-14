import { describe, expect, it } from "vitest";
import { supportedLanguages } from "@/i18n";
import en from "@/i18n/locales/en.json";
import es from "@/i18n/locales/es.json";

/**
 * Flatten locale objects into dot-separated key paths. Arrays are treated as
 * leaf values (for example plural forms) and are never flattened by index.
 */
function flatten(
  value: unknown,
  prefix = "",
  result = new Map<string, unknown>(),
): Map<string, unknown> {
  if (Array.isArray(value)) {
    result.set(prefix || "(root)", value);
    return result;
  }

  if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      flatten(child, prefix ? `${prefix}.${key}` : key, result);
    }
    return result;
  }

  result.set(prefix || "(root)", value);
  return result;
}

function emptyValueKeys(values: Map<string, unknown>): string[] {
  return [...values]
    .filter(([, value]) => typeof value === "string" && value.trim().length === 0)
    .map(([key]) => key);
}

const flattenedEs = flatten(es);
const flattenedEn = flatten(en);
const spanishKeys = [...flattenedEs.keys()].sort();
const englishKeys = [...flattenedEn.keys()].sort();

describe("locale parity", () => {
  it("has identical flattened key sets in Spanish and English", () => {
    expect(englishKeys).toEqual(spanishKeys);
  });

  it("has no empty values in either locale", () => {
    expect(emptyValueKeys(flattenedEs)).toEqual([]);
    expect(emptyValueKeys(flattenedEn)).toEqual([]);
  });

  it("supports exactly Spanish and English", () => {
    expect([...supportedLanguages]).toEqual(["es", "en"]);
  });
});
