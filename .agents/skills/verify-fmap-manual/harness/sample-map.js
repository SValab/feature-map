'use strict';
const fs = require('fs');
const path = require('path');
const { WORK } = require('.');

const FM = path.resolve(__dirname, '..', '..', 'feature-map');
const samples = require(path.join(FM, 'scripts', 'testing', 'samples'));
const { SCHEMA_VERSION } = require(path.join(FM, 'scripts', 'lib', 'store'));
const OUT = path.join(WORK, 'sample-map');

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(path.join(FM, 'fixture', 'app', '.feature-map'), OUT, { recursive: true });
const flowchart = (w, layout) => ({ ...w, id: `${w.id}.flowchart`, diagram: { ...w.diagram, kind: 'flowchart', layout } });
const give = (feature, flows) => {
  for (const w of flows) fs.writeFileSync(path.join(OUT, 'workflows', `${w.id}.json`), JSON.stringify({ schema_version: SCHEMA_VERSION, ...w }, null, 2) + '\n');
  const file = path.join(OUT, 'features', `${feature}.json`);
  const f = JSON.parse(fs.readFileSync(file, 'utf8'));
  f.workflows = [...(f.workflows || []), ...flows.map((w) => w.id)];
  fs.writeFileSync(file, JSON.stringify(f, null, 2) + '\n');
};
give('feat.supplier.suspend', [samples.roundClosing, samples.certificateExpiry]);
give('feat.supplier.register', [samples.guidanceBySettings]);
give('feat.supplier.approve', [flowchart(samples.invoiceStatusBySettings, 'spine_and_exits')]);
const inStages = (w) => ({ ...w, diagram: { ...w.diagram, stages: samples.STAGES[w.id.replace(/\.flowchart$/, '')] } });
give('feat.order.expire-stale', [inStages(samples.invoice), inStages(flowchart(samples.paperCapture, 'top_down'))]);
console.log(`sample map: ${OUT}; build it with launch --map ${path.relative(process.cwd(), OUT).split(path.sep).join('/')}`);
