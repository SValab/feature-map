'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { submitOrder } = require('../src/orders/order-service');

const active = { status: 'active' };
const line = (unitPrice) => ({ lines: [{ quantity: 1, unitPrice }] });

test('a small order is submitted', () => {
  assert.strictEqual(submitOrder(active, line(100)).status, 'submitted');
});

test('a large order waits for approval', () => {
  assert.strictEqual(submitOrder(active, line(20000)).status, 'pending_approval');
});

test('a suspended supplier cannot submit an order', () => {
  assert.throws(() => submitOrder({ status: 'suspended' }, line(100)), /SUPPLIER_NOT_ACTIVE/);
});
