'use strict';
// ponytail: checks only the JSON Schema keywords in CHECKED. A schema that uses any other keyword fails to
// load, so no rule is skipped without notice. Swap in ajv if the schemas outgrow these.
const path = require('path');
const { readJson } = require('./store');

const SCHEMA_DIR = path.join(__dirname, '..', '..', 'schemas');
const CHECKED = ['$ref', 'type', 'const', 'enum', 'pattern', 'minLength', 'minimum', 'maximum', 'required', 'properties', 'additionalProperties', 'items', 'minItems', 'maxItems', 'uniqueItems', 'anyOf', 'oneOf'];
const NOTES = ['$schema', '$id', '$defs', 'title', 'description'];
const cache = new Map();

function audit(node, file, at) {
  for (const key of Object.keys(node)) {
    if (!CHECKED.includes(key) && !NOTES.includes(key)) throw new Error(`${file} ${at}: lib/schema.js does not check the keyword "${key}". Use the keywords it checks, or add "${key}" to it.`);
  }
  for (const [k, v] of Object.entries({ ...node.properties, ...node.$defs })) audit(v, file, `${at}/${k}`);
  if (node.items) audit(node.items, file, `${at}/items`);
  for (const key of ['anyOf', 'oneOf']) (node[key] || []).forEach((v, i) => audit(v, file, `${at}/${key}/${i}`));
  if (node.additionalProperties && typeof node.additionalProperties === 'object') audit(node.additionalProperties, file, `${at}/additionalProperties`);
}

function loadSchema(file) {
  if (!cache.has(file)) {
    const doc = readJson(path.join(SCHEMA_DIR, file));
    audit(doc, file, '#');
    cache.set(file, doc);
  }
  return cache.get(file);
}

function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (Number.isInteger(v)) return 'integer';
  return typeof v;
}

function check(schema, value, at, errors, doc) {
  if (schema.$ref) {
    const [file, pointer] = schema.$ref.split('#');
    const target = file ? loadSchema(file) : doc;
    let node = target;
    for (const part of pointer.split('/').filter(Boolean)) node = node[part];
    return check(node, value, at, errors, target);
  }
  const t = typeOf(value);
  if (schema.type) {
    const allowed = [].concat(schema.type);
    if (!allowed.includes(t) && !(t === 'integer' && allowed.includes('number'))) {
      errors.push(`${at}: expected ${allowed.join(' or ')}, found ${t}`);
      return;
    }
  }
  if ('const' in schema && value !== schema.const) errors.push(`${at}: must be ${JSON.stringify(schema.const)}, found ${JSON.stringify(value)}`);
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${at}: ${JSON.stringify(value)} is not one of ${schema.enum.join(', ')}`);
  if (t === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${at}: ${JSON.stringify(value)} does not match ${schema.pattern}`);
    if (schema.minLength && value.length < schema.minLength) errors.push(`${at}: must not be empty`);
  }
  if (t === 'integer' || t === 'number') {
    if ('minimum' in schema && value < schema.minimum) errors.push(`${at}: ${value} is below the minimum ${schema.minimum}`);
    if ('maximum' in schema && value > schema.maximum) errors.push(`${at}: ${value} is above the maximum ${schema.maximum}`);
  }
  if (t === 'array') {
    if (schema.minItems && value.length < schema.minItems) errors.push(`${at}: needs at least ${schema.minItems} item(s)`);
    if ('maxItems' in schema && value.length > schema.maxItems) errors.push(`${at}: holds at most ${schema.maxItems} item(s)`);
    if (schema.uniqueItems && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) errors.push(`${at}: holds a repeated item`);
    if (schema.items) value.forEach((v, i) => check(schema.items, v, `${at}[${i}]`, errors, doc));
  }
  if (t === 'object') {
    for (const key of schema.required || []) if (!(key in value)) errors.push(`${at}: missing required property "${key}"`);
    const props = schema.properties || {};
    for (const [key, v] of Object.entries(value)) {
      const where = at === '$' ? key : `${at}.${key}`;
      if (props[key]) check(props[key], v, where, errors, doc);
      else if (schema.additionalProperties === false) errors.push(`${where}: unknown property. Allowed: ${Object.keys(props).join(', ')}`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') check(schema.additionalProperties, v, where, errors, doc);
    }
  }
  for (const key of ['anyOf', 'oneOf']) {
    if (!schema[key]) continue;
    const misses = schema[key].map((s) => {
      const e = [];
      check(s, value, at, e, doc);
      return e;
    });
    const fits = misses.filter((e) => !e.length).length;
    if (!fits) errors.push(`${at}: fits none of the allowed shapes: ${misses.map((e) => e.map((m) => m.replace(`${at}: `, '')).join(', ')).join('; or ')}`);
    else if (key === 'oneOf' && fits > 1) errors.push(`${at}: fits ${fits} of the allowed shapes, and must fit exactly one`);
  }
}

// Returns a list of messages. An empty list means the value fits the schema.
function validate(schemaRef, value) {
  const errors = [];
  const [file, pointer = ''] = schemaRef.split('#');
  const doc = loadSchema(file);
  check({ $ref: `#${pointer}` }, value, '$', errors, doc);
  return errors;
}

// Follows $refs to the node they name. Gives that node, the document it sits in, and the name of the last $defs
// entry, such as text or lifecycle.
function follow(schema, doc) {
  let name = null;
  while (schema.$ref) {
    const [file, pointer] = schema.$ref.split('#');
    if (file) doc = loadSchema(file);
    schema = pointer.split('/').filter(Boolean).reduce((node, part) => node[part], doc);
    name = pointer.split('/').pop();
  }
  return { schema, doc, name };
}

// One line per field of an object schema, nested fields indented four spaces below their parent. A * marks a
// required field. Each line gives what the field holds and its description.
function fieldLines(schema, doc, depth = 0) {
  const required = new Set(schema.required || []);
  const lines = [];
  for (const [key, raw] of Object.entries(schema.properties || {})) {
    const { text, children } = describe(raw, doc, depth + 1);
    const about = raw.description || follow(raw, doc).schema.description;
    lines.push(`${'    '.repeat(depth)}${required.has(key) ? '* ' : '  '}${key}: ${text}${about ? `. ${about}` : ''}`, ...children);
  }
  return lines;
}

function describe(raw, doc, depth) {
  const { schema, doc: at, name } = follow(raw, doc);
  const nested = () => (depth < 5 ? fieldLines(schema, at, depth) : []);
  if ('const' in schema) return { text: `always ${JSON.stringify(schema.const)}`, children: [] };
  if (schema.enum) return { text: `one of ${schema.enum.join(', ')}`, children: [] };
  if (schema.items) {
    const item = describe(schema.items, at, depth);
    return { text: `list of ${item.text}`, children: item.children };
  }
  if (schema.properties) return { text: name && name !== 'items' ? name : 'object', children: nested() };
  if (schema.type === 'string') return { text: schema.pattern ? `text matching ${schema.pattern}` : schema.minLength ? 'text' : 'text, may be empty', children: [] };
  return { text: [].concat(schema.type || name || 'any value').join(' or '), children: [] };
}

// The fields of a schema file, as fmap schema prints them.
function fields(schemaFile) {
  const doc = loadSchema(schemaFile);
  return fieldLines(doc, doc);
}

module.exports = { validate, audit, loadSchema, fields };
