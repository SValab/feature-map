'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const SCRIPTS = path.join(__dirname, '..');
const SETS_VERSION = /['"]?\bschema_version['"]?\]?\s*(?::|=(?!=))(?!\s*(?:store\.)?SCHEMA_VERSION\b)/g;

function breaches() {
  const found = [];
  for (const file of fs.readdirSync(SCRIPTS, { recursive: true }).filter((f) => f.endsWith('.js'))) {
    const text = fs.readFileSync(path.join(SCRIPTS, file), 'utf8');
    for (const m of text.matchAll(SETS_VERSION)) {
      const line = text.slice(0, m.index).split('\n').length;
      found.push(`${file}:${line}: ${text.split('\n')[line - 1].trim()}`);
    }
  }
  return found;
}

test('code and tests take a record\'s schema version from SCHEMA_VERSION', () => {
  assert.deepStrictEqual(breaches(), [], 'Each line above writes schema_version from a literal or another record. Write schema_version: SCHEMA_VERSION, importing SCHEMA_VERSION from lib/store.js (CODING_STANDARDS.md, "Records and messages", rule 1).');
});
