'use strict';
const { arr } = require('./store');

// The page script loads this file the first time a reader searches: browsers let a page opened from disk load a
// script, but not fetch a data file.
const INDEX = 'search-index.js';

const NO_AREA = 'No area yet';

const row = (title, kind, areaName, link, words) => [title, kind, areaName, link, words];

function placed(contents, key, areaPage, taskHeading, paths) {
  const inAreas = contents.areas.flatMap((a) => a[key].map((x) => [x, a.d.name, `${areaPage(a.d.id)}#${x.id}`]));
  const seen = new Set(inAreas.map(([x]) => x));
  const loose = contents.tasks.filter((t) => !t.area).flatMap((t) => t[key].filter((x) => !seen.has(x) && seen.add(x)).map((x) => [x, NO_AREA, `${paths.task(t.f.id)}#${taskHeading}`]));
  return [...inAreas, ...loose];
}

function searchIndex(contents, paths) {
  const area = (t) => (t.area ? contents.get(t.area).name : NO_AREA);
  const rows = [
    ...contents.areas.map((a) => row(a.d.name, 'a', '', paths.area(a.d.id), a.d.summary || '')),
    ...contents.tasks.map((t) => row(t.f.name, 't', area(t), paths.task(t.f.id), [t.f.summary, ...arr(t.f.actors)].join(' '))),
    ...placed(contents, 'messages', paths.messages, 'messages', paths).map(([o, areaName, link]) => row(o.message || o.name, 'm', areaName, link, [o.name, o.summary, o.next_step].join(' '))),
    ...placed(contents, 'rules', paths.rules, 'rules', paths).map(([r, areaName, link]) => row(r.name, 'r', areaName, link, r.statement || '')),
  ];
  return [INDEX, `window.MANUAL_INDEX=${JSON.stringify(rows)};\n`];
}

const searchForm = (form, action, input, { label = '', hits = true } = {}) =>
  `<form class="${form}" action="${action}" role="search">${label}<input name="q" type="search" autocomplete="off" ${input}>${hits ? '<div class="hits" hidden></div>' : ''}</form>`;

const searchPage = (paths) => ({
  title: 'Search',
  path: paths.search,
  body: `<h1>Search</h1>\n${searchForm('bigfind', paths.search, 'aria-label="Search the manual"', { hits: false })}\n<div id="results"></div>`,
});

module.exports = { searchIndex, searchPage, searchForm };
