'use strict';
const h = require('./index');

const [cmd, ...rest] = process.argv.slice(2);
const dash = rest.indexOf('--');
const own = dash < 0 ? rest : rest.slice(0, dash);
const flag = (f) => own.includes(f);
const value = (f) => (own.includes(f) ? own[own.indexOf(f) + 1] : undefined);

const commands = {
  async launch() {
    const s = await h.launch({ keepData: flag('--keep-data'), map: value('--map'), manualArgs: dash < 0 ? [] : rest.slice(dash + 1) });
    return `ready: ${h.manualUrl()}\nChrome pid ${s.chrome.pid}, DevTools port ${s.chrome.port}; fixture commit ${s.fixtureCommit.slice(0, 7)}; built ${s.builtOn}`;
  },
  doctor: async () => `ok: manual built by fmap at ${await h.doctor({ allowDirty: flag('--allow-dirty') })}; ${h.manualUrl()}`,
  stop: () => h.stop({ keepData: flag('--keep-data') }),
};

if (!commands[cmd]) {
  console.error('usage: cli.js launch [--keep-data] [--map <map dir>] [-- <fmap manual args>] | doctor [--allow-dirty] | stop [--keep-data]');
  process.exit(2);
}
commands[cmd]().then(
  (out) => console.log(out),
  (e) => {
    console.error(`${cmd} failed: ${e.message}`);
    process.exit(1);
  },
);
