'use strict';
// Loaded with node --require: the first three attempts to create .feature-map/.lock fail with EPERM, as Windows
// answers while another process's delete of that file is still pending (a network drive, or a file system without
// POSIX delete semantics). NTFS on Windows 10 and later deletes at once, so a test cannot get this state for real.
const fs = require('fs');
const create = fs.writeFileSync;
let refusals = 3;
fs.writeFileSync = function (file, data, options) {
  if (refusals > 0 && String(file).endsWith('.lock') && options && options.flag === 'wx') {
    refusals--;
    throw Object.assign(new Error(`EPERM: operation not permitted, open '${file}'`), { code: 'EPERM' });
  }
  return create.apply(this, arguments);
};
process.on('exit', () => {
  if (!refusals) return;
  console.error(`${refusals} of the 3 refusals of .feature-map/.lock were never asked for`);
  process.exitCode = 1;
});
