#!/usr/bin/env node
/**
 * Anti-Copyright / IP Guard for Metrópolis
 * Scans product source files (packages/ and apps/) for forbidden trademarks
 * and classic board-game nomenclature that must be replaced by original terms.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SCAN_DIRS = ['packages', 'apps'];
const IGNORE_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'android', '.git']);
const ALLOWED_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.html', '.css']);

// Regex patterns for forbidden brand/nomenclature terms (case-insensitive, word boundaries)
const FORBIDDEN_PATTERNS = [
  { pattern: /\bmonopoly\b/i, replacement: 'Metrópolis' },
  { pattern: /\bhasbro\b/i, replacement: '(remove brand reference)' },
  { pattern: /\bcaja de comunidad\b/i, replacement: 'Fondo Cívico' },
  { pattern: /\bcommunity chest\b/i, replacement: 'Fondo Cívico' },
  { pattern: /\bparking gratuito\b/i, replacement: 'Plaza Cívica' },
  { pattern: /\bfree parking\b/i, replacement: 'Plaza Cívica' },
  { pattern: /\bc[aá]rcel\b/i, replacement: 'Auditoría Fiscal / Detención' },
  { pattern: /\bjail\b/i, replacement: 'Detención / Auditoría Fiscal' },
  { pattern: /\bsuerte\b/i, replacement: 'Eventos de Mercado' },
  { pattern: /\brailroad\b/i, replacement: 'Nodo de Transporte' },
];

const violations = [];

function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath);
    } else if (ALLOWED_EXTS.has(path.extname(entry.name))) {
      // Skip package-lock files
      if (entry.name === 'package-lock.json') continue;
      const content = fs.readFileSync(fullPath, 'utf8');
      const lines = content.split(/\r?\n/);
      lines.forEach((line, idx) => {
        for (const { pattern, replacement } of FORBIDDEN_PATTERNS) {
          if (pattern.test(line)) {
            violations.push({
              file: path.relative(ROOT, fullPath),
              line: idx + 1,
              match: line.match(pattern)?.[0] ?? 'unknown',
              replacement,
              snippet: line.trim().slice(0, 120),
            });
          }
        }
      });
    }
  }
}

for (const dir of SCAN_DIRS) {
  walk(path.join(ROOT, dir));
}

if (violations.length > 0) {
  console.error(`\n[ip-guard] FAILED — found ${violations.length} forbidden IP term(s):\n`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line}  "${v.match}" -> use "${v.replacement}"`);
    console.error(`    ${v.snippet}`);
  }
  console.error('');
  process.exit(1);
}

console.log('[ip-guard] PASS — zero forbidden trademark/nomenclature terms found.');
