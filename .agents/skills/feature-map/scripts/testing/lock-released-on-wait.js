'use strict';
const fs = require('fs');
const path = require('path');
const wait = Atomics.wait;
let waited = false;
Atomics.wait = () => {
  Atomics.wait = wait;
  waited = true;
  fs.rmSync(path.join('.feature-map', '.lock'));
  return 'timed-out';
};
process.on('exit', () => {
  if (waited) return;
  console.error('the command never waited for .feature-map/.lock');
  process.exitCode = 1;
});
