#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const expectedRootPairs = [
  ["README.md", "README.es.md"],
  ["CONTRIBUTING.md", "CONTRIBUTING.es.md"],
  ["SECURITY.md", "SECURITY.es.md"],
  ["CHANGELOG.md", "CHANGELOG.es.md"],
];

const errors = [];
const pendingPairs = [];
const filesToCheck = new Set();

function fromRoot(file) {
  return path.relative(root, file).split(path.sep).join("/");
}

function collectMarkdownFiles(directory) {
  if (!existsSync(directory)) {
    return [];
  }

  const files = [];

  function walk(current) {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);

      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
        files.push(fullPath);
      }
    }
  }

  walk(directory);
  return files.sort((a, b) => a.localeCompare(b));
}

function lineNumberAt(text, index) {
  return text.slice(0, index).split("\n").length;
}

function maskFencedCode(text) {
  const lines = text.split("\n");
  let fence = null;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const opening = line.match(/^ {0,3}(`{3,}|~{3,})/);

    if (fence === null) {
      if (opening) {
        fence = { character: opening[1][0], length: opening[1].length };
        lines[index] = " ".repeat(line.length);
      }
      continue;
    }

    const closing = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
    if (
      closing &&
      closing[1][0] === fence.character &&
      closing[1].length >= fence.length
    ) {
      fence = null;
    }
    lines[index] = " ".repeat(line.length);
  }

  return lines.join("\n");
}

function maskMarkdown(text) {
  let masked = maskFencedCode(text);
  masked = masked.replace(/(`+)([\s\S]*?)\1/g, (match) => match.replace(/[^\n]/g, " "));
  masked = masked.replace(/<!--[\s\S]*?-->/g, (match) => match.replace(/[^\n]/g, " "));
  return masked;
}

function findClosingParenthesis(text, openingIndex) {
  let depth = 0;
  let escaped = false;
  let insideAngleDestination = false;

  for (let index = openingIndex; index < text.length; index += 1) {
    const character = text[index];

    if (escaped) {
      escaped = false;
      continue;
    }

    if (character === "\\") {
      escaped = true;
      continue;
    }

    if (insideAngleDestination) {
      if (character === ">") {
        insideAngleDestination = false;
      }
      continue;
    }

    if (character === "<" && depth === 1) {
      insideAngleDestination = true;
      continue;
    }

    if (character === "(") {
      depth += 1;
    } else if (character === ")") {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }

  return -1;
}

function parseInlineDestination(rawDestination) {
  let destination = rawDestination.trim();

  if (!destination) {
    return null;
  }

  if (destination.startsWith("<")) {
    const closingAngle = destination.indexOf(">");
    if (closingAngle === -1) {
      return destination.slice(1).trim() || null;
    }
    return destination.slice(1, closingAngle).trim() || null;
  }

  const title = destination.match(
    /\s+(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\([^)]*\))\s*$/,
  );

  if (title && title.index !== undefined) {
    destination = destination.slice(0, title.index).trim();
  }

  destination = destination.replace(/\\([\\`*{}[\]()#+\-.!_<> ])/g, "$1");
  return destination.trim() || null;
}

function collectLinks(file) {
  const text = readFileSync(file, "utf8");
  const masked = maskMarkdown(text);
  const links = [];

  const inlineLink = /!?\[[^\]\n]*\]\(/g;
  let match;

  while ((match = inlineLink.exec(masked)) !== null) {
    const openingIndex = inlineLink.lastIndex - 1;
    const closingIndex = findClosingParenthesis(masked, openingIndex);

    if (closingIndex === -1) {
      continue;
    }

    const rawDestination = text.slice(openingIndex + 1, closingIndex);
    const destination = parseInlineDestination(rawDestination);

    if (destination !== null) {
      links.push({
        destination,
        line: lineNumberAt(masked, match.index),
      });
    }

    inlineLink.lastIndex = closingIndex + 1;
  }

  const referenceDefinition = /^[ \t]{0,3}\[([^\]\n]+)\]:[ \t]*(?:<([^>\n]+)>|(\S+))/gm;

  while ((match = referenceDefinition.exec(masked)) !== null) {
    if (match[1].startsWith("^")) {
      continue;
    }

    const destination = match[2] ?? match[3];
    if (destination) {
      links.push({
        destination,
        line: lineNumberAt(masked, match.index),
      });
    }
  }

  return links;
}

function cleanDestination(destination) {
  let value = destination.trim();

  const fragmentIndex = value.indexOf("#");
  if (fragmentIndex !== -1) {
    value = value.slice(0, fragmentIndex);
  }

  const queryIndex = value.indexOf("?");
  if (queryIndex !== -1) {
    value = value.slice(0, queryIndex);
  }

  try {
    value = decodeURIComponent(value);
  } catch {
    // Keep the original value so a broken escape still reports a useful path.
  }

  return value.trim();
}

function isIgnoredDestination(destination) {
  if (!destination) {
    return true;
  }

  if (destination.startsWith("#")) {
    return true;
  }

  if (destination.startsWith("//")) {
    return true;
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(destination)) {
    return true;
  }

  if (destination.startsWith("/") || destination.startsWith("\\")) {
    return true;
  }

  if (/^[a-zA-Z]:[\\/]/.test(destination)) {
    return true;
  }

  return false;
}

function checkRelativeLinks(file) {
  const links = collectLinks(file);
  let checked = 0;

  for (const { destination, line } of links) {
    const cleaned = cleanDestination(destination);

    if (isIgnoredDestination(cleaned)) {
      continue;
    }

    checked += 1;
    const target = path.resolve(path.dirname(file), cleaned);

    if (!existsSync(target)) {
      errors.push(
        `${fromRoot(file)}:${line}: broken relative link "${destination}" (resolved to ${fromRoot(target)}).`,
      );
    }
  }

  return checked;
}

for (const [englishFile, spanishFile] of expectedRootPairs) {
  const englishPath = path.join(root, englishFile);
  const spanishPath = path.join(root, spanishFile);
  const hasEnglish = existsSync(englishPath);
  const hasSpanish = existsSync(spanishPath);

  if (hasEnglish && hasSpanish) {
    filesToCheck.add(englishPath);
    filesToCheck.add(spanishPath);
  } else if (hasEnglish) {
    filesToCheck.add(englishPath);
    errors.push(
      `Missing ${spanishFile} (found ${englishFile} without its Spanish pair).`,
    );
  } else if (hasSpanish) {
    filesToCheck.add(spanishPath);
    errors.push(
      `Missing ${englishFile} (found ${spanishFile} without its English pair).`,
    );
  } else {
    pendingPairs.push(`${englishFile} / ${spanishFile}`);
  }
}

const englishDocsDir = path.join(root, "docs", "en");
const spanishDocsDir = path.join(root, "docs", "es");
const englishDocs = collectMarkdownFiles(englishDocsDir);
const spanishDocs = collectMarkdownFiles(spanishDocsDir);

function byRelativePath(directory, files) {
  return new Map(
    files.map((file) => [
      path.relative(directory, file).split(path.sep).join("/"),
      file,
    ]),
  );
}

const englishByPath = byRelativePath(englishDocsDir, englishDocs);
const spanishByPath = byRelativePath(spanishDocsDir, spanishDocs);

for (const [relativePath, file] of englishByPath) {
  filesToCheck.add(file);
  if (!spanishByPath.has(relativePath)) {
    errors.push(
      `Missing docs/es/${relativePath} (found docs/en/${relativePath} without its Spanish pair).`,
    );
  }
}

for (const [relativePath, file] of spanishByPath) {
  filesToCheck.add(file);
  if (!englishByPath.has(relativePath)) {
    errors.push(
      `Missing docs/en/${relativePath} (found docs/es/${relativePath} without its English pair).`,
    );
  }
}

let checkedLinks = 0;
for (const file of [...filesToCheck].sort((a, b) => a.localeCompare(b))) {
  checkedLinks += checkRelativeLinks(file);
}

const lines = ["Documentation parity check"];
lines.push(`  docs/en: ${englishDocs.length} Markdown file(s)`);
lines.push(`  docs/es: ${spanishDocs.length} Markdown file(s)`);
lines.push(`  root pairs found: ${expectedRootPairs.length - pendingPairs.length}`);
lines.push(`  relative links checked: ${checkedLinks}`);

if (pendingPairs.length > 0) {
  lines.push("", "Pending root pairs (neither file exists yet):");
  for (const pair of pendingPairs) {
    lines.push(`  - ${pair}`);
  }
}

if (errors.length > 0) {
  lines.push("", `Errors (${errors.length}):`);
  for (const error of errors) {
    lines.push(`  - ${error}`);
  }
} else {
  lines.push(
    "",
    "All existing documentation pairs are complete and all relative links resolve.",
  );
}

process.stdout.write(`${lines.join("\n")}\n`);
process.exitCode = errors.length === 0 ? 0 : 1;
