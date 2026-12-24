/** node translate/index.mjs <folder with recordings> <outDir> */
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toOperations } from './operations.mjs';
import { writePlaywright } from './playwright.mjs';
import { writeSelenium } from './selenium.mjs';
import { nameFrom } from './text.mjs';

const TEMPLATES = fileURLToPath(new URL('./templates/', import.meta.url));

export function translate(input) {
  const journey = { ...input.journey, name: input.journey.name ?? '' };
  const plan = { journey, ...toOperations(input) };
  return { id: nameFrom(journey.id), playwright: writePlaywright(plan), selenium: writeSelenium(plan) };
}

export function translateFolder(from, to) {
  const tests = readdirSync(from).filter((f) => f.endsWith('.json')).sort()
    .map((f) => {
      try { return translate(JSON.parse(readFileSync(path.join(from, f), 'utf8'))); }
      catch (e) { throw new Error(`${f}: ${e.message}`, { cause: e }); }
    });
  const names = tests.map((t) => t.id.toLowerCase());
  if (new Set(names).size !== names.length) throw new Error('Two journeys give the same test name');
  cpSync(TEMPLATES, to, { recursive: true });
  const javaDir = path.join(to, 'selenium/src/test/java/trial');
  mkdirSync(path.join(to, 'playwright/tests'), { recursive: true });
  for (const t of tests) {
    writeFileSync(path.join(to, 'playwright/tests', `${t.id}.spec.ts`), t.playwright);
    writeFileSync(path.join(javaDir, `${t.id}Test.java`), t.selenium);
  }
  return tests.map((t) => t.id);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [from, to] = process.argv.slice(2);
  if (!from || !to) { console.error('Usage: node translate/index.mjs <folder with recordings> <outDir>'); process.exit(2); }
  console.log(`Wrote ${translateFolder(from, to).join(', ')} to ${to}`);
}
