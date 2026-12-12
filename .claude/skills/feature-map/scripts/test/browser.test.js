'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { pathToFileURL } = require('url');
const { tmp, write, edit, fmap, repo, copy } = require('../testing/harness');
const { chrome } = require('../testing/chrome');
const { SCHEMA_VERSION } = require('../lib/store');
const { guidanceBySettings: clarify, invoiceStatusBySettings: invoiceLife, roundClosing, bid: wideFlowchart, paperCapture: narrowFlowchart, STAGES } = require('../testing/samples');

const MESSAGE = 'Order {order number} is refused: {reason}.';
const REMINDER_CLAIMS_APPROVAL = { 'guidance-approval': 'required' };
let browser;
let root;
let built;
before(async () => {
  built = repo();
  built.commit('map');
  const released = fmap(built.dir, 'release', '1.0');
  assert.strictEqual(released.code, 0, released.out);
  edit(built.dir, '.feature-map/outcomes/outcome.order.rejected.json', (o) => ({ ...o, message: MESSAGE }));
  const settings = clarify.settings.map((s) => (s.id === 'unanswered-question-reminder' ? { ...s, applies_when: REMINDER_CLAIMS_APPROVAL } : s));
  write(built.dir, `.feature-map/workflows/${clarify.id}.json`, { schema_version: SCHEMA_VERSION, ...clarify, settings });
  edit(built.dir, '.feature-map/features/feat.supplier.register.json', (f) => void (f.workflows = [clarify.id]));
  const invoiceLifeWithLapse = {
    ...invoiceLife,
    steps: [...invoiceLife.steps, { id: 'approval-lapses', type: 'action', actor: 'Officer', status: 'Rejected', description: 'The officer rejects the invoice when the approver gives no answer in time.' }],
    transitions: [...invoiceLife.transitions, { from: 'approve', to: 'approval-lapses', condition: 'No answer in time.' }, { from: 'approval-lapses', to: 'rejected' }],
  };
  write(built.dir, `.feature-map/workflows/${invoiceLife.id}.json`, { schema_version: SCHEMA_VERSION, ...invoiceLifeWithLapse });
  edit(built.dir, '.feature-map/features/feat.supplier.approve.json', (f) => void (f.workflows = [invoiceLife.id]));
  const reminder = clarify.settings.find((s) => s.id === 'unanswered-question-reminder');
  const roundClosingByReminder = {
    ...roundClosing,
    settings: [...roundClosing.settings, reminder],
    steps: roundClosing.steps.map((s) => (s.id === 'remind-officer' ? { ...s, only_when: { [reminder.id]: 'on' } } : s)),
    transitions: [...roundClosing.transitions, { from: 'remind-closing', to: 'questions-close', only_when: { [reminder.id]: 'off' } }],
  };
  write(built.dir, `.feature-map/workflows/${roundClosing.id}.json`, { schema_version: SCHEMA_VERSION, ...roundClosingByReminder });
  edit(built.dir, '.feature-map/features/feat.supplier.suspend.json', (f) => void (f.workflows = [roundClosing.id]));
  for (const { diagram, ...flowchart } of [wideFlowchart, narrowFlowchart]) write(built.dir, `.feature-map/workflows/${flowchart.id}.json`, { schema_version: SCHEMA_VERSION, ...flowchart });
  edit(built.dir, '.feature-map/features/feat.order.expire-stale.json', (f) => void (f.workflows = [wideFlowchart.id, narrowFlowchart.id]));
  const setup = path.join(tmp(), 'northwind.json');
  fs.writeFileSync(setup, JSON.stringify({ setup: 'Northwind Council', settings_read_on: '2026-11-30', settings: [] }));
  const r = fmap(built.dir, 'manual', '--setup', setup);
  assert.strictEqual(r.code, 0, r.out);
  root = path.join(built.dir, '.feature-map/manual');
  browser = await chrome();
});
after(() => browser && browser.close());

const url = (rel) => pathToFileURL(path.join(root, rel)).href;
const text = "(e) => e.textContent.replace(/\\s+/g, ' ').trim()";
const hits = (where) => `[...document.querySelectorAll('${where} a')].map(${text})`;
const linked = (where) => `[...document.querySelectorAll('${where} a')].map((a) => [(${text})(a), a.getAttribute('href')])`;

test('a click zooms the front picture in from the product to an area to a task, and Back and Esc zoom out again; with the movement switched off each step is there at once, scrolling no longer zooms, and the next visit remembers it', async () => {
  const wide = { width: 1280, height: 800 };
  const tab = await browser.open(url('index.html'), wide);
  const place = "(decodeURIComponent(location.hash.slice(1)) || 'product')";
  const arrives = (id) => tab.waitFor(`${place} === '${id}' && ${place}`);
  const click = (selector) => tab.eval(`document.querySelector('${selector}').click(), ${place}`);
  const escape = "document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))";
  const [area, task] = ['domain.supplier-management', 'feat.supplier.approve'];
  const [intoArea, intoTask] = [`.zone[data-id="${area}"]>.cover`, `.task[data-id="${task}"] .cover`];
  const open = `[...document.querySelectorAll('.inside.live')].filter((x) => {
    const [r, s] = [x, document.querySelector('.stage')].map((e) => e.getBoundingClientRect());
    return r.left < s.left + s.width / 2 && r.right > s.left + s.width / 2 && r.top < s.top + s.height / 2 && r.bottom > s.top + s.height / 2;
  }).map((x) => x.querySelector('.title').textContent)`;
  const scrolls = "!document.querySelector('.stage').dispatchEvent(new WheelEvent('wheel', { deltaY: -300, clientX: 700, clientY: 400, bubbles: true, cancelable: true }))";
  const switched = "document.querySelector('.movement').getAttribute('aria-checked')";

  assert.deepStrictEqual([await tab.eval(open), await tab.eval(switched)], [[], 'true']);
  assert.strictEqual(await click(intoArea), 'product', 'the picture moves before it arrives');
  await arrives(area);
  assert.deepStrictEqual(await tab.eval(open), ['Supplier Management']);
  await click(intoTask);
  await arrives(task);
  assert.deepStrictEqual(await tab.eval(open), ['Supplier Management', 'Approve Supplier']);
  await tab.eval('history.back()');
  await arrives(area);
  await tab.waitFor(`${open}.length === 1`);
  await tab.eval(escape);
  await arrives('product');
  assert.strictEqual(await tab.eval(scrolls), true, 'scrolling zooms');

  await tab.go(url('index.html'));
  await click('.movement');
  await tab.go(url('index.html'));
  assert.strictEqual(await tab.eval(switched), 'false');
  assert.deepStrictEqual([await click(intoArea), await click(intoTask)], [area, task]);
  assert.strictEqual(await tab.eval(`${escape}, ${place}`), area);
  assert.strictEqual(await tab.eval(scrolls), false, 'scrolling moves the page instead');
  await tab.eval('localStorage.clear()');

  const calm = await browser.open(url('index.html'), wide, { calm: true });
  assert.strictEqual(await calm.eval(switched), 'false', 'a device set to reduce motion starts with it off');
});

test('on the front picture, a person picked under "Show what matters to" fades what they do not use and draws their threads, the zoom buttons go in and out, Tab goes on inside the place just opened, and the next visit remembers the words', async () => {
  const tab = await browser.open(url('index.html'), { width: 1280, height: 800 });
  const picked = `[[...document.querySelectorAll('.zone.dim>.cover b')].map((b) => b.textContent), document.querySelectorAll('.thread.shown').length]`;
  const pick = (name) => tab.eval(`[...document.querySelectorAll('.lens button')].find((b) => b.textContent === '${name}').click(), ${picked}`);
  assert.deepStrictEqual([await pick('Administrator'), await pick('Supplier'), await pick('Everyone')], [[['Procurement'], 1], [[], 2], [[], 0]]);

  const scale = "new DOMMatrix(getComputedStyle(document.querySelector('.world')).transform).a";
  const zoom = (way) => tab.eval(`document.querySelector('[data-zoom=${way}]').click(), ${scale}`);
  await tab.eval("document.querySelector('.movement').click()");
  const whole = await tab.eval(scale);
  const nearer = await zoom('in');
  assert.ok(nearer > whole, `${nearer} is nearer than ${whole}`);
  assert.strictEqual(await zoom('all'), whole);

  const visits = await tab.eval('history.length');
  assert.strictEqual(await tab.eval("document.querySelector('[data-zoom=all]').click(), history.length"), visits, 'the whole product, asked for again, is no new place to go back from');

  await tab.eval(`document.querySelector('.zone[data-id="domain.supplier-management"]>.cover').focus()`);
  await tab.press('Enter');
  await tab.waitFor("location.hash === '#domain.supplier-management'");
  assert.strictEqual(await tab.eval("document.activeElement.getAttribute('aria-label')"), 'Supplier Management');
  await tab.press('Tab');
  assert.strictEqual(await tab.eval("document.activeElement.closest('.zone').dataset.id + ' ' + location.hash"), 'domain.supplier-management #domain.supplier-management');

  await tab.eval("document.querySelector('.views [data-view=words]').click()");
  await tab.go(url('index.html'));
  assert.strictEqual(await tab.eval("document.querySelector('main').dataset.view"), 'words');
  await tab.eval('localStorage.clear()');
});

test('on a very large window, the whole product still shows each area closed, with its people and outside systems', async () => {
  const tab = await browser.open(url('index.html'), { width: 3840, height: 2160 });
  assert.deepStrictEqual(await tab.eval(`[[...document.querySelectorAll('.zone>.cover')].map((c) => c.style.opacity), document.querySelectorAll('.inside.live').length, [...document.querySelectorAll('.person,.system')].every((p) => p.checkVisibility({ visibilityProperty: true }) && getComputedStyle(p).opacity === '1')]`), [['1', '1'], 0, true]);
});

test('a narrow window has the front page in words alone, whose five stops each show more, and a place in the address opens at that place', async () => {
  const tab = await browser.open(`${url('index.html')}#feat.supplier.approve`, { width: 390, height: 800 });
  const shown = `(() => {
    const drawn = (s) => [...document.querySelectorAll(s)].filter((e) => e.checkVisibility()).length;
    return [drawn('.stage,.views'), drawn('.in-areas'), drawn('.in-tasks'), drawn('.in-summaries'), drawn('.in-links:not(:empty)')];
  })()`;
  const box = await tab.eval("(() => { const r = document.getElementById('feat.supplier.approve').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()");
  assert.strictEqual(box, true);
  const stops = [];
  for (const n of [1, 2, 3, 4, 5]) stops.push(await tab.eval(`document.querySelector('.stops [data-detail="${n}"]').click(), ${shown}`));
  assert.deepStrictEqual(stops, [[0, 0, 0, 0, 0], [0, 2, 0, 0, 0], [0, 2, 5, 0, 0], [0, 2, 5, 5, 0], [0, 2, 5, 5, 6]]);
  assert.strictEqual(await tab.eval('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true);
});

test('from the home page search box, quick find shows the best matches, Enter opens the grouped search page, a result opens its task, and there a pasted message finds its entry', async () => {
  const tab = await browser.open(url('index.html'), { width: 390, height: 800 });
  await tab.eval("document.querySelector('.bigfind input').focus()");
  await tab.type('suspend');
  assert.deepStrictEqual(await tab.waitFor(`document.querySelector('.bigfind .hits a') && ${hits('.bigfind .hits')}`), [
    'Task Suspend Supplier · Supplier Management',
    'Rule Supplier must be active · Procurement',
    'Rule Supplier must be active · Supplier Management',
  ]);
  await tab.press('Enter');
  assert.strictEqual(await tab.waitFor("location.pathname.endsWith('/search.html') && document.querySelector('#results a') && location.search"), '?q=suspend');
  assert.deepStrictEqual(await tab.eval(`[...document.querySelectorAll('#results h2, #results a')].map(${text})`), [
    'Tasks 1', 'Task Suspend Supplier · Supplier Management',
    'Rules 2', 'Rule Supplier must be active · Procurement', 'Rule Supplier must be active · Supplier Management',
  ]);
  await tab.eval("document.querySelector('#results a').click()");
  assert.strictEqual(await tab.waitFor("location.pathname.endsWith('/tasks/feat.supplier.suspend.html') && document.readyState === 'complete' && document.querySelector('h1').textContent"), 'Suspend Supplier');
  await tab.press('/');
  await tab.type('approve sup');
  assert.deepStrictEqual(await tab.waitFor(`document.querySelector('.find .hits a') && ${linked('.find .hits')}`), [['Task Approve Supplier · Supplier Management', '../tasks/feat.supplier.approve.html']]);
  await tab.eval("document.querySelector('.find input').select()");
  await tab.type('Order PO-1042 is refused: the supplier Acme Ltd is not active.');
  assert.deepStrictEqual(await tab.waitFor("document.querySelector('.find input').value.startsWith('Order') && [document.querySelector('.find .hits a')].map((a) => [a.innerHTML, a.getAttribute('href')])[0]"), [
    '<span class="kind">Message</span> Order <var>order number</var> is refused: <var>reason</var>. <span class="area">· Procurement</span>',
    '../messages/domain.procurement.html#outcome.order.rejected',
  ]);
});

test('a reader picks the part of a page that is wrong, writes what is wrong, and copies a report that names its records, the release, the commit, the build date, the copy, and the setup with its read date; when the browser blocks copying, the report is left selected', async () => {
  const tab = await browser.open(url('tasks/feat.order.submit.html'));
  assert.deepStrictEqual(await tab.eval(`[...document.querySelectorAll('.report option')].map(${text})`), [
    'The whole page', 'Before this', 'How it goes', 'Rules this task follows', 'Messages you may see',
  ]);
  await tab.eval("document.querySelector('.report summary').click(); const part = document.querySelector('.report select'); part.selectedIndex = 3; part.dispatchEvent(new Event('change'))");
  await tab.eval("document.querySelector('.report .words').focus()");
  await tab.type('The limit for large orders is 10 000, not 5 000.');
  const report = [
    'What is wrong: The limit for large orders is 10 000, not 5 000.',
    '',
    'For the team: please leave this as it is',
    'Page: Submit Purchase Order (tasks/feat.order.submit.html)',
    'Part: Rules this task follows',
    'Record ids: rule.supplier.active rule.order.approval-threshold',
    'Release: 1.0',
    `Source commit: ${built.base}`,
    `Built: ${new Date().toISOString().slice(0, 10)}`,
    'Copy: reader',
    'Setup: Northwind Council',
    'Settings read on: 2026-11-30',
  ].join('\n');

  await browser.grant(['clipboardReadWrite', 'clipboardSanitizedWrite']);
  await tab.eval("document.querySelector('.report button').click()");
  // The Windows clipboard turns each line end into \r\n.
  const copied = await tab.waitFor("document.querySelector('.report [role=status]').textContent === 'Copied.' && navigator.clipboard.readText()");
  assert.strictEqual(copied.replace(/\r\n/g, '\n'), report);

  await browser.permit('clipboard-write', 'denied');
  await tab.eval("document.querySelector('.report .words').focus(); document.querySelector('.report button').click()");
  const blocked = 'Your browser blocked copying, so the report is selected. Press Ctrl+C to copy it.';
  assert.deepStrictEqual(await tab.waitFor(`document.querySelector('.report [role=status]').textContent === ${JSON.stringify(blocked)} && (({ value, selectionStart, selectionEnd }) => [document.querySelector('.report [role=status]').textContent, document.activeElement.className, value.slice(selectionStart, selectionEnd)])(document.querySelector('.report .text'))`), [blocked, 'text', report]);
});

test('on a task with settings, each answer fades the steps it rules out and drops the tags it settles, a question an answer rules out greys out with its reason unless its tags still show, and a full answer swaps in the drawing of the one route left', async () => {
  const tab = await browser.open(url('tasks/feat.supplier.register.html'));
  const seen = `(() => {
    const words = ${text};
    const full = document.querySelector('figure.diagram:not(.route)');
    const shows = (e) => getComputedStyle(e).display !== 'none';
    const why = (f) => (shows(f.querySelector('.ruled-out')) ? words(f.querySelector('.ruled-out')) : 'locked with no reason');
    const chosen = (f) => words(f.querySelector('input:checked').parentElement);
    return {
      questions: [...document.querySelectorAll('.questions fieldset')].map((f) => [words(f.querySelector('legend')), f.disabled ? why(f) : chosen(f)]),
      drawing: full.hidden ? 'route ' + [...document.querySelectorAll('figure.route')].filter((f) => !f.hidden).map((f) => f.dataset.route).join(' ') : 'full',
      faded: [...full.querySelectorAll('[data-step]')].filter((g) => getComputedStyle(g).opacity < 1).map((g) => g.dataset.step).sort(),
      tags: [...full.querySelectorAll('[data-step]')].map((g) => [g.dataset.step, [...g.querySelectorAll('[data-prefix]')].filter(shows).map(words).join(' ')]).filter(([, t]) => t).map((s) => s.join(': ')).sort(),
    };
  })()`;
  const answer = (setting, value) => tab.eval(`document.querySelector('.questions [data-setting="${setting}"] input[value="${value}"]').click()`);
  const [approval, committee, reminder] = clarify.settings.map((s) => s.question);
  const APPROVER = ['approve', 'notify-approver', 'notify-declined', 'request-approval'];
  const tags = (approver, officer, remind) => [
    ...APPROVER.map((id) => `${id}: ${approver}`), `officer-publish: ${officer}`, `covering-published: ${officer}`, `remind-officer: ${remind}`,
  ].filter((t) => !t.endsWith(': ')).sort();
  const committeeRuledOut = `Does not apply with your answers: only asked when the answer to “${approval}” is “Yes”.`;

  assert.deepStrictEqual(await tab.eval(seen), {
    questions: [[approval, 'Not sure'], [committee, 'Not sure'], [reminder, 'Not sure']],
    drawing: 'full',
    faded: [],
    tags: tags('[Approval on] [Committee]', '[Approval off] or [No committee]', '[Reminder]'),
  });
  await answer('guidance-approval', 'not-required');
  assert.deepStrictEqual(await tab.eval(seen), {
    questions: [[approval, 'No'], [committee, committeeRuledOut], [reminder, 'Not sure']],
    drawing: 'full',
    faded: APPROVER,
    tags: tags('', '', '[Reminder]'),
  });
  assert.deepStrictEqual(await tab.eval(`[...document.querySelectorAll('ol.steps .tag')].map((t) => [...t.children].filter((e) => getComputedStyle(e).display !== 'none').map(${text}).join(' ')).filter(Boolean)`), ['[Reminder]']);
  await answer('unanswered-question-reminder', 'on');
  assert.deepStrictEqual(await tab.eval(seen), {
    questions: [[approval, 'No'], [committee, committeeRuledOut], [reminder, 'Yes']],
    drawing: 'route 3',
    faded: APPROVER,
    tags: [],
  });
  await answer('guidance-approval', 'required');
  assert.deepStrictEqual(await tab.eval(seen), {
    questions: [[approval, 'Yes'], [committee, 'Not sure'], [reminder, 'Yes']],
    drawing: 'full',
    faded: [],
    tags: tags('[Committee]', '[No committee]', ''),
  });
});

test('in a workflow in stages, an answer swaps a stage\'s drawing for its route\'s, and a click on that stage in the overview scrolls to the route\'s drawing, clear of the masthead', async () => {
  const dir = copy();
  write(dir, `.feature-map/workflows/${clarify.id}.json`, { schema_version: SCHEMA_VERSION, ...clarify, diagram: { ...clarify.diagram, stages: STAGES[clarify.id] } });
  edit(dir, '.feature-map/features/feat.supplier.register.json', (f) => void (f.workflows = [clarify.id]));
  const r = fmap(dir, 'manual');
  assert.strictEqual(r.code, 0, r.out);
  const tab = await browser.open(pathToFileURL(path.join(dir, '.feature-map/manual/tasks/feat.supplier.register.html')).href);
  const stage = `${clarify.id}.stage-answer`;
  await tab.eval("document.querySelector('.questions [data-setting=\"guidance-approval\"] input[value=\"not-required\"]').click()");
  await tab.eval(`document.querySelector('figure.diagram:not(.route) a[href="#${stage}"]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`);
  assert.deepStrictEqual(await tab.waitFor(`location.hash === '#${stage}' && (() => {
    const anchor = document.getElementById('${stage}');
    const shown = [...document.querySelectorAll('figure.diagram')].find((f) => anchor.compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING && !f.hidden);
    const top = shown.getBoundingClientRect().top;
    return { drawing: shown.dataset.route ? 'route ' + shown.dataset.route : 'full', scrolled: scrollY > 0, clear: top >= document.querySelector('.masthead').getBoundingClientRect().bottom && top < innerHeight };
  })()`), { drawing: 'route 2', scrolled: true, clear: true });
});

test('in a state machine, an answer fades a status or an arrow only once it rules out every step that status or arrow gathers, and fades an arrow once it fades the status the arrow leaves', async () => {
  const tab = await browser.open(url('tasks/feat.supplier.approve.html'));
  const seen = `(() => {
    const full = document.querySelector('figure.diagram:not(.route)');
    const faded = [...full.querySelectorAll('[data-status], [data-change]')].filter((g) => getComputedStyle(g).opacity < 1);
    return [full.hidden ? 'route' : 'full', ...faded.map((g) => g.dataset.status || g.dataset.change).sort()];
  })()`;
  const answer = (value) => tab.eval(`document.querySelector('.questions [data-setting="invoice-approval"] input[value="${value}"]').click()`);
  assert.deepStrictEqual(await tab.eval(seen), ['full']);
  await answer('required');
  assert.deepStrictEqual(await tab.eval(seen), ['full']);
  await answer('not-required');
  assert.deepStrictEqual(await tab.eval(seen), ['full', 'Awaiting approval', 'Awaiting approval->Approved', 'Awaiting approval->Rejected', 'Submitted->Awaiting approval']);
});

test('a timeline wider than a narrow window opens scrolled to the day its days count from, so does the route timeline an answer swaps in, and on a wide window neither scrolls nor moves', async () => {
  const seen = `[...document.querySelectorAll('figure.diagram')].filter((f) => !f.hidden && f.querySelector('line[data-anchor]')).map((f) => {
    const tick = f.querySelector('line[data-anchor]').getBoundingClientRect();
    const box = f.getBoundingClientRect();
    return { drawing: f.dataset.route ? 'route ' + f.dataset.route : 'full', scrolls: f.scrollWidth > f.clientWidth, moved: f.scrollLeft > 0, anchorInView: tick.left >= box.left && tick.right <= Math.min(box.right, innerWidth) };
  })`;
  const narrow = { scrolls: true, moved: true, anchorInView: true };
  const wide = { scrolls: false, moved: false, anchorInView: true };
  for (const [width, view] of [[375, narrow], [1280, wide]]) {
    const tab = await browser.open(url('tasks/feat.supplier.suspend.html'), { width, height: 800 });
    const answer = async (value) => {
      await tab.eval(`document.querySelector('.questions [data-setting="unanswered-question-reminder"] input[value="${value}"]').click()`);
      return tab.eval(seen);
    };
    assert.deepStrictEqual(await tab.eval(seen), [{ drawing: 'full', ...view }], `${width} px wide, on load`);
    assert.deepStrictEqual(await answer('off'), [{ drawing: 'route 2', ...view }], `${width} px wide, no reminder`);
    assert.deepStrictEqual(await answer(''), [{ drawing: 'full', ...view }], `${width} px wide, not sure again`);
  }
});

test('a flowchart wider than the text column widens up to the window, one wider still opens scrolled with its start in view, and narrow flowcharts and timelines keep the column width', async () => {
  const seen = (starts) => `(() => {
    const column = document.querySelector('main.column').getBoundingClientRect().width;
    const starts = ${JSON.stringify(starts)};
    return {
      pageScrollsSideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      figures: [...document.querySelectorAll('figure.diagram:not(.route)')].map((f, i) => {
        const box = f.getBoundingClientRect();
        const drawing = Number(f.querySelector('svg').getAttribute('width')) + f.offsetWidth - f.clientWidth;
        const start = starts[i] && f.querySelector('[data-step="' + starts[i] + '"]').getBoundingClientRect();
        return {
          frame: box.width === column ? 'column' : box.width === drawing ? 'drawing' : box.width === innerWidth - 48 ? 'window' : box.width,
          inWindow: box.left >= 0 && box.right <= document.documentElement.clientWidth,
          scrolls: f.scrollWidth > f.clientWidth,
          ...(start ? { startInView: start.left >= box.left && start.right <= box.right } : {}),
        };
      }),
    };
  })()`;
  const fixtureStart = JSON.parse(fs.readFileSync(path.join(built.dir, '.feature-map/workflows/flow.order.submit.json'), 'utf8')).entry_steps[0];
  const flowchart = (frame, scrolls) => ({ frame, inWindow: true, scrolls, startInView: true });
  const timeline = (scrolls) => ({ frame: 'column', inWindow: true, scrolls });
  for (const [width, page, starts, figures] of [
    [1280, 'tasks/feat.order.submit', [fixtureStart], [flowchart('drawing', false)]],
    [1280, 'tasks/feat.order.expire-stale', [wideFlowchart.entry_steps[0], narrowFlowchart.entry_steps[0]], [flowchart('window', true), flowchart('column', false)]],
    [1280, 'tasks/feat.supplier.suspend', [], [timeline(false)]],
    [375, 'tasks/feat.order.submit', [fixtureStart], [flowchart('column', true)]],
    [375, 'tasks/feat.order.expire-stale', [wideFlowchart.entry_steps[0], narrowFlowchart.entry_steps[0]], [flowchart('column', true), flowchart('column', true)]],
    [375, 'tasks/feat.supplier.suspend', [], [timeline(true)]],
  ]) {
    const tab = await browser.open(url(`${page}.html`), { width, height: 800 });
    assert.deepStrictEqual(await tab.eval(seen(starts)), { pageScrollsSideways: false, figures }, `${page}, ${width} px wide`);
  }
});

test('the masthead fits a narrow window, even with a long product name, and on a wide window the search box keeps its place beside the title', async () => {
  const measureMasthead = `(() => {
    const input = document.querySelector('.masthead .find input');
    const style = getComputedStyle(input);
    const pen = document.createElement('canvas').getContext('2d');
    pen.font = style.font;
    const box = input.getBoundingClientRect();
    const brand = document.querySelector('.masthead .brand').getBoundingClientRect();
    return {
      twelveCharactersShow: input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) >= pen.measureText('0'.repeat(12)).width,
      inWindow: box.left >= 0 && box.right <= document.documentElement.clientWidth,
      titleInWindow: brand.right <= document.documentElement.clientWidth,
      scrollsSideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      besideTitle: box.top < brand.bottom && brand.top < box.bottom,
      afterTitle: box.left - brand.right,
      width: box.width,
      fromRightEdge: document.documentElement.clientWidth - box.right,
    };
  })()`;
  const fits = { twelveCharactersShow: true, inWindow: true, titleInWindow: true, scrollsSideways: false };
  const besideTitle = { ...fits, besideTitle: true, fromRightEdge: 24 };
  const longName = 'Northwind Borough Council Procurement Portal';
  for (const [viewport, expected, name] of [
    [{ width: 375, height: 800 }, fits, longName],
    [{ width: 1280, height: 800 }, { ...besideTitle, width: 416 }],
    [undefined, { ...besideTitle, afterTitle: 16 }, longName],
  ]) {
    const named = name ? `document.querySelector('.masthead .brand').firstChild.textContent = ${JSON.stringify(name)}; ${measureMasthead}` : measureMasthead;
    const seen = await (await browser.open(url('tasks/feat.supplier.suspend.html'), viewport)).eval(named);
    const where = viewport ? `${viewport.width} px wide` : 'the default size';
    assert.deepStrictEqual(Object.fromEntries(Object.keys(expected).map((k) => [k, seen[k]])), expected, name ? `${where}, named ${name}` : where);
  }
});

test('on the A to Z page, the letters stay in view below the masthead as the list scrolls, on a narrow window and a wide one', async () => {
  for (const width of [375, 1280]) {
    const tab = await browser.open(url('a-to-z.html'), { width, height: 300 });
    const seen = await tab.eval(`(() => {
      scrollTo(0, document.documentElement.scrollHeight);
      const masthead = Math.max(0, document.querySelector('.masthead').getBoundingClientRect().bottom);
      const letters = document.querySelector('.az a').getBoundingClientRect();
      return { scrolled: scrollY > 0, lettersBelowMasthead: letters.top >= masthead, noGapAbove: document.querySelector('.az').getBoundingClientRect().top <= masthead, lettersInView: letters.bottom <= innerHeight };
    })()`);
    assert.deepStrictEqual(seen, { scrolled: true, lettersBelowMasthead: true, noGapAbove: true, lettersInView: true }, `${width} px wide`);
  }
});

test('the browser tests fail and say what to install when Chrome or the WebSocket is missing', () => {
  const missing = path.join(tmp(), 'chrome.exe');
  const start = `require(${JSON.stringify(require.resolve('../testing/chrome'))}).chrome({ places: [] }).then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); })`;
  for (const [flags, named, message] of [
    [[], '', 'No Chrome found. Install Google Chrome, or set FMAP_CHROME to the path of Chrome or Chromium.'],
    [[], missing, `FMAP_CHROME names ${missing}, which does not exist. Set FMAP_CHROME to the path of Chrome or Chromium.`],
    [['--no-experimental-websocket'], '', `The browser tests need Node.js 22.4 or later for its built-in WebSocket. This is Node.js ${process.version}.`],
  ]) {
    const r = spawnSync(process.execPath, [...flags, '-e', start], { encoding: 'utf8', env: { ...process.env, FMAP_CHROME: named } });
    assert.deepStrictEqual([r.status, r.stderr.trim()], [1, message]);
  }
});
