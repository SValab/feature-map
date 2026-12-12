'use strict';
// Runs nightly from the scheduler. Nothing in either portal links to it.
const STALE_AFTER_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

function expireStaleOrders(orders, now = Date.now()) {
  const expired = [];
  for (const order of orders) {
    if (order.status === 'draft' && now - order.createdAt > STALE_AFTER_DAYS * DAY) {
      order.status = 'expired';
      expired.push(order);
    }
  }
  return expired;
}

module.exports = { expireStaleOrders, STALE_AFTER_DAYS };
