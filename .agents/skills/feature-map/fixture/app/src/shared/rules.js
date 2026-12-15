'use strict';
// Eligibility checks shared by supplier and order functionality.

function isSupplierActive(supplier) {
  return supplier.status === 'active';
}

module.exports = { isSupplierActive };
