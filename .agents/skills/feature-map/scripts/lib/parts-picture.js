'use strict';
const { arr } = require('./store');
const { overBudget } = require('./svg');
const { drawBoxes } = require('./box-picture');

const TYPE_NAME = { app: 'App', service: 'Service', job: 'Job', store: 'Data store', external: 'Outside system' };
const HAS_OWN_PICTURE = ['app', 'service', 'job'];

function draw(parts, { layered, placeLabels, href = () => null }) {
  const byId = new Map(parts.map((p) => [p.id, p]));
  const links = parts.flatMap((p) => arr(p.uses).filter((u) => byId.has(u.to)).map((u) => ({ from: p.id, to: u.to, label: u.how })));
  const picture = (shown, shownLinks, slug, title, main) => drawBoxes({
    boxes: shown.map((p) => ({ id: p.id, kind: p.type, name: p.name, note: TYPE_NAME[p.type], heavy: p === main })),
    links: shownLinks,
  }, { layered, placeLabels, slug, title, href });
  if (!links.length) return { diagrams: [] };
  if (!overBudget({ boxes: parts.length, links: links.length }).length) return { diagrams: [{ role: 'whole', ...picture(parts, links, 'parts', 'How the parts work together') }] };

  const aroundOne = (p, i) => {
    const own = links.filter((l) => l.from === p.id || l.to === p.id);
    const near = new Set([p.id, ...own.flatMap((l) => [l.from, l.to])]);
    return own.length ? [{ role: 'part', part: p.id, ...picture(parts.filter((x) => near.has(x.id)), own, `part-${i + 1}`, `What ${p.name} works with`, p) }] : [];
  };
  return { diagrams: HAS_OWN_PICTURE.flatMap((type) => parts.filter((p) => p.type === type)).flatMap(aroundOne) };
}

module.exports = { draw, TYPE_NAME };
