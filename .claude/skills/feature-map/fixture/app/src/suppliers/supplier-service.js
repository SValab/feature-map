'use strict';
const { isSupplierActive } = require('../shared/rules');

function registerSupplier(suppliers, { name, taxNumber }) {
  if (!name || !taxNumber) throw new Error('MISSING_DETAILS');
  if (suppliers.some((s) => s.taxNumber === taxNumber)) throw new Error('DUPLICATE_TAX_NUMBER');
  const supplier = { id: suppliers.length + 1, name, taxNumber, status: 'pending' };
  suppliers.push(supplier);
  return supplier;
}

function approveSupplier(supplier) {
  if (supplier.status !== 'pending') throw new Error('NOT_PENDING');
  supplier.status = 'active';
  return supplier;
}

function suspendSupplier(supplier, reason) {
  if (!isSupplierActive(supplier)) throw new Error('SUPPLIER_NOT_ACTIVE');
  if (!reason) throw new Error('REASON_REQUIRED');
  supplier.status = 'suspended';
  supplier.suspensionReason = reason;
  return supplier;
}

module.exports = { registerSupplier, approveSupplier, suspendSupplier };
