'use strict';
// Administration Portal: staff-only actions.
const { approveSupplier, suspendSupplier } = require('../suppliers/supplier-service');

module.exports = [
  { method: 'POST', path: '/admin/suppliers/:id/approve', role: 'admin', handler: approveSupplier },
  { method: 'POST', path: '/admin/suppliers/:id/suspend', role: 'admin', handler: suspendSupplier },
];
