'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { read, write, edit, fmap, copy, F, SUSPENDED, OFFERED } = require('../testing/harness');

test('the verification gaps are the records whose assessment is only inferred, apart from classifications', () => {
  const dir = copy();
  edit(dir, '.feature-map/rules/rule.order.stale-expiry.json', (r) => void (r.knowledge.assessment = 'inferred'));
  const gaps = fmap(dir, 'coverage').stdout.split('## Verification gaps')[1].split('\n## ')[0];
  assert.deepStrictEqual(gaps.split('\n').filter((l) => l.startsWith('- ')), [
    '- Job scheduler (`component.job-scheduler`) (component) — inferred',
    '- Abandoned drafts expire (`rule.order.stale-expiry`) (rule) — inferred',
  ], 'the domains and capabilities of the map are inferred too, and are left out');
});

test('the coverage report ranks every concern by severity, with its impact', () => {
  const dir = copy();
  edit(dir, '.feature-map/rules/rule.supplier.active.json', (r) => void Object.assign(r, SUSPENDED, { enforcement: 'display' }));
  edit(dir, F + 'feat.order.submit.json', (f) => void (f.observations = [OFFERED, { ...OFFERED, severity: 'high', statement: 'The order total leaves out the tax.', impact: 'The supplier is paid less than the order says.' }]));
  edit(dir, '.feature-map/exploration/tasks/task.f0f23454.json', (t) => void Object.assign(t, { state: 'needs_review', stop_reason: 'Nothing in the repository schedules the job.' }));
  const task = read(dir, '.feature-map/exploration/tasks/task.f0f23454.json');
  write(dir, '.feature-map/exploration/tasks/task.0e71dec5.json', { ...task, id: 'task.0e71dec5', target: 'ev.expire-job.source', work: 'review', objective: 'Where does the scheduler that runs the expiry job live?', stop_reason: 'Waiting for a person to decide.', dedup_key: 'ev.expire-job.source|review' });
  const concerns = fmap(dir, 'coverage').stdout.match(/## Concerns\n([\s\S]*?)\n## /)[1].split('\n').filter((l) => l.startsWith('- '));
  assert.deepStrictEqual(concerns, [
    '- **critical** Supplier must be active (`rule.supplier.active`) — enforced only on screen: a request sent directly is not refused — Impact: A suspended supplier can still submit orders, so the business pays a supplier it has stopped trusting.',
    '- **high** Submit Purchase Order (`feat.order.submit`) — The order total leaves out the tax. — Impact: The supplier is paid less than the order says.',
    "- **medium** Large orders need approval (`rule.order.approval-threshold`) — discrepancy suspected: The software submits an order of exactly 10 000 without approval. The procurement policy says 10 000 or more needs approval. — Impact: An order of exactly 10 000 reaches the supplier without a procurement manager's approval. Few orders hit the threshold exactly.",
    '- **low** Submit Purchase Order (`feat.order.submit`) — The screen offers Submit to a supplier who is not approved, and the server then refuses the order. — Impact: An unapproved supplier fills in an order and only then learns they cannot send it.',
    '- **not rated** `ev.expire-job.source` — task `task.0e71dec5` needs review: Where does the scheduler that runs the expiry job live? _(stopped: Waiting for a person to decide.)_',
    '- **not rated** Expire Stale Orders (`feat.order.expire-stale`) — task `task.f0f23454` needs review: Find what schedules the expiry job, and confirm the 30-day rule by running the job against sample orders. _(stopped: Nothing in the repository schedules the job.)_',
  ]);
});
