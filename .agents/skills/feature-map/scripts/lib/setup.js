'use strict';
const fs = require('fs');
const path = require('path');
const { arr, of, live } = require('./store');
const { Stop } = require('./frontier');
const { settingKind, allows, narrow } = require('./settings');

const ABOUT = 'Fill in setup with the name its people use, settings_read_on with the date you read the settings (YYYY-MM-DD), and each value as its value_format says, from the setup\'s database and environment. Leave a value null when you cannot find it: the manual then asks that setting\'s question and lists it under "Not yet described". Keep this file outside the repository, because it names a customer. Then run fmap manual --setup <this file>.';

const ROWS_NAME = 'A row names a role or a rule, never a person.';

const valueIds = (s) => arr(s.values).map((v) => v.id);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isRows = (v) => Array.isArray(v) && v.every(isText);
const byTenderType = (fits) => (v) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0 && Object.values(v).every(fits);

const SHAPES = {
  choice: { format: 'The id of one allowed value.', fits: (v, s) => valueIds(s).includes(v), into: 'settled' },
  tender: { format: 'For each tender type, the id of the allowed value a new tender of that type starts with: {"<tender type>": "<value id>"}.', fits: (v, s) => byTenderType((x) => valueIds(s).includes(x))(v), into: 'defaults' },
  value: { format: 'The value as a person sees it in the product, as text, or "" when the setup leaves it empty.', fits: (v) => typeof v === 'string', into: 'printed' },
  list: { format: `The rows in the order a person sees them: ["<row>", ...], or [] when the setup has none. ${ROWS_NAME}`, fits: isRows, into: 'printed' },
  grouped: { format: `For each tender type, its rows in the order a person sees them: {"<tender type>": ["<row>", ...]}, with [] for a type that has none. ${ROWS_NAME}`, fits: byTenderType(isRows), into: 'printed' },
};
const shapeOf = (s) => ({ value: 'value', list: s.grouped_by ? 'grouped' : 'list' }[settingKind(s)] || (s.set_by === 'tender' ? 'tender' : 'choice'));

function setupTemplate(map) {
  const settings = of(map, 'workflow').filter(live).flatMap((w) => arr(w.settings).map((s) => ({
    workflow: w.id,
    setting: s.id,
    name: s.name,
    kind: settingKind(s),
    set_by: s.set_by,
    read_from: s.read_from || null,
    ...(s.values ? { allowed_values: Object.fromEntries(s.values.map((v) => [v.id, v.name])) } : {}),
    value_format: SHAPES[shapeOf(s)].format,
    value: null,
  })));
  return { about: ABOUT, setup: '', settings_read_on: '', settings };
}

function writeTemplate(map, file) {
  const inside = path.relative(map.root, file);
  if (!inside.startsWith('..') && !path.isAbsolute(inside)) throw new Stop(`${file} is inside the repository, and a filled settings file names a customer. Run fmap manual --setup-template <file> with a file outside ${map.root}.`);
  if (fs.existsSync(file)) throw new Stop(`${file} already exists, and may hold filled settings. Run fmap manual --setup-template <file> with a new file.`);
  const template = setupTemplate(map);
  fs.writeFileSync(file, JSON.stringify(template, null, 2) + '\n');
  return template.settings.length;
}

function readSetup(file) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Stop(`${file} is not a settings file that fmap can read: ${e.message}. Run fmap manual --setup-template <file> to write a blank one.`);
  }
  if (!isText(data.setup) || !isText(data.settings_read_on)) throw new Stop(`${file} needs the setup's name in setup and the date its settings were read in settings_read_on. Fill them in, then run fmap manual --setup ${file} again.`);
  const values = new Map(arr(data.settings).filter((x) => x && x.value != null).map((x) => [`${x.workflow} ${x.setting}`, x.value]));
  return { name: data.setup.trim(), readOn: data.settings_read_on.trim(), valueOf: (w, s) => values.get(`${w.id} ${s.id}`) };
}

function asSetUp(setup, w) {
  const view = { settled: {}, defaults: {}, printed: {}, missing: [] };
  for (const s of arr(w.settings)) {
    const shape = SHAPES[shapeOf(s)];
    const value = setup.valueOf(w, s);
    if (value !== undefined && shape.fits(value, s)) view[shape.into][s.id] = value;
    else view.missing.push(s);
  }
  view.missing = view.missing.filter((s) => allows(s.applies_when, view.settled));
  const triggered = !arr(w.triggers).length || w.triggers.some((t) => allows(t.only_when, view.settled));
  const flow = narrow({ ...w, settings: arr(w.settings).filter((s) => !(s.id in view.settled)) }, view.settled);
  return { ...view, flow, off: !triggered || (arr(w.steps).length > 0 && !flow.steps.length) };
}

module.exports = { writeTemplate, readSetup, asSetUp };
