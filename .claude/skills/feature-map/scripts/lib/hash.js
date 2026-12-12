'use strict';
const crypto = require('crypto');

const canonical = (v) => {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])]));
  return v;
};

const stableHash = (value) => crypto.createHash('sha1').update(JSON.stringify(canonical(value))).digest('hex');

module.exports = { stableHash };
