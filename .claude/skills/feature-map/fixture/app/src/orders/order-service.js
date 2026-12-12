'use strict';
const { isSupplierActive } = require('../shared/rules');

const APPROVAL_THRESHOLD = 10000;

function submitOrder(supplier, order) {
  if (!isSupplierActive(supplier)) throw new Error('SUPPLIER_NOT_ACTIVE');
  if (!order.lines || order.lines.length === 0) throw new Error('EMPTY_ORDER');
  const total = order.lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);
  order.total = total;
  order.status = total > APPROVAL_THRESHOLD ? 'pending_approval' : 'submitted';
  order.submittedAt = Date.now();
  return order;
}

module.exports = { submitOrder, APPROVAL_THRESHOLD };
