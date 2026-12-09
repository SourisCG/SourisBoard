#!/usr/bin/env node
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const localesDir = path.join(root, "src", "i18n", "locales");
const locales = ["es", "en"];

/**
 * Flatten a locale object into dot-separated key paths. Arrays are locale leaf
 * values (for example plural forms) and are never flattened into indexes.
 */
function flatten(value, prefix = "", result = new Map()) {
  if (Array.isArray(value)) {
    result.set(prefix || "(root)", value);
    return result;
  }

  if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      flatten(child, prefix ? `${prefix}.${key}` : key, result);
    }
    return result;
  }

  result.set(prefix || "(root)", value);
  return result;
}

function loadLocale(locale) {
  const file = path.join(localesDir, `${locale}.json`);

  try {
    return flatten(JSON.parse(readFileSync(file, "utf8")));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { error: `Could not read ${path.relative(root, file)}: ${message}` };
  }
}

const messages = [];
const loaded = new Map();

for (const locale of locales) {
  const result = loadLocale(locale);

  if (result instanceof Map) {
    loaded.set(locale, result);
  } else {
    messages.push(result.error);
  }
}

if (messages.length > 0) {
  process.stderr.write(`${messages.join("\n")}\n`);
  process.exitCode = 1;
} else {
  const localeMaps = new Map(locales.map((locale) => [locale, loaded.get(locale)]));
  const keySets = new Map(
    locales.map((locale) => [locale, new Set(localeMaps.get(locale).keys())]),
  );
  const allKeys = [...new Set([...keySets.get("es"), ...keySets.get("en")])].sort();

  const missing = Object.fromEntries(locales.map((locale) => [locale, []]));
  const empty = Object.fromEntries(locales.map((locale) => [locale, []]));

  for (const key of allKeys) {
    for (const locale of locales) {
      if (!keySets.get(locale).has(key)) {
        missing[locale].push(key);
      }
    }
  }

  for (const locale of locales) {
    for (const [key, value] of localeMaps.get(locale)) {
      if (typeof value === "string" && value.trim() === "") {
        empty[locale].push(key);
      }
    }
  }

  const lines = ["i18n locale parity check"];
  for (const locale of locales) {
    lines.push(
      `  ${locale}.json: ${keySets.get(locale).size} flattened key(s), ${empty[locale].length} empty value(s)`,
    );
  }

  const errors = [];
  for (const locale of locales) {
    for (const key of missing[locale]) {
      const otherLocale = locale === "es" ? "en" : "es";
      errors.push(
        `Key "${key}" is missing from ${locale}.json (present in ${otherLocale}.json).`,
      );
    }
    for (const key of empty[locale]) {
      errors.push(`Key "${key}" has an empty value in ${locale}.json.`);
    }
  }

  if (errors.length === 0) {
    lines.push("", "All locale keys match and every value is non-empty.");
  } else {
    lines.push("", `Errors (${errors.length}):`);
    for (const error of errors) {
      lines.push(`  - ${error}`);
    }
  }

  process.stdout.write(`${lines.join("\n")}\n`);
  process.exitCode = errors.length === 0 ? 0 : 1;
}
