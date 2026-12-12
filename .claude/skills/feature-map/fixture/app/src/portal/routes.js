'use strict';
// Supplier Desk: what a supplier can do for themselves.
const { registerSupplier } = require('../suppliers/supplier-service');
const { submitOrder } = require('../orders/order-service');

module.exports = [
  { method: 'POST', path: '/suppliers', handler: registerSupplier },
  { method: 'POST', path: '/orders', handler: submitOrder },
];
