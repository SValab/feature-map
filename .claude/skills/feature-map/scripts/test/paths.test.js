'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { decisions, calls, procedures } = require('../lib/paths');
const { SCHEMA_VERSION } = require('../lib/store');
const { read, write, edit, fmap, git, tmp, copy, repo, E, F, PLACEHOLDER, explorationTasks } = require('../testing/harness');

const source = (...lines) => lines.join('\n');

test('a decision line gives its line, the whole statement it starts, and the number of tests joined in it', () => {
  assert.deepStrictEqual(decisions(source(
    'Sub Save()',
    '  If sFee <> sCurFee Or _',
    '     sC1 <> sCurC1 Then',
    '    Rebuild',
    '  End If',
    'End Sub',
  ), 'Project.cls'), [{ line: 2, text: 'If sFee <> sCurFee Or sC1 <> sCurC1 Then', conditions: 2 }]);
});

test('two decisions on one line make one entry that shows both statements and adds up their conditions', () => {
  assert.deepStrictEqual(
    decisions('<%If Request("late") = "1" Then%>Late<%End If%> <%If IsBlocked(u) And HasDebt(u) Then%>Blocked<%End If%>', 'a.asp'),
    [{ line: 1, text: 'If Request("late") = "1" Then / If IsBlocked(u) And HasDebt(u) Then', conditions: 3 }],
  );
});

test('the scanner finds each decision of a language and nothing else', () => {
  const rows = [
    ['VB branches, cases, and error handlers', 'a.cls', source(
      'On Error GoTo ErrHandler',
      'On Error Resume Next',
      'On Error GoTo 0',
      'If a And b Then',
      'ElseIf c OrElse d AndAlso e Then',
      'Else',
      'End If',
      'Select Case kind',
      '  Case 17: Save a',
      '  Case Else',
      'End Select',
      'If a Then x = b And c',
      'x = IIf(a, 1, 2)',
      'x = 1: If b Then y = 2',
    ), [[1, 1], [2, 1], [4, 2], [5, 3], [9, 1], [10, 1], [12, 1], [13, 1], [14, 1]]],
    ['VB loops, comments, and strings', 'a.vb', source(
      'For i = 1 To 10',
      'Do While a And b',
      'Loop Until c Or d',
      "' If a Then",
      'Rem If a Then',
      'x = "If a Then: IIf(a, ""b"", c)"',
      "x = 1 ' If a Then",
      'Catch ex As Exception',
    ), [[8, 1]]],
    ['an ASP page, where only code decides', 'page.asp', source(
      "<p>Don't stop if (you) like</p>",
      '<% if a and b then %><b>yes</b><% else if c then %>',
      '<% end if %>',
      '<%= IIf(a, "x", "y") %>',
      '<script>',
      "  if (ready && <%= flag %>) go('if (x)');",
      '  var n = wide ? 1 : 2;',
      '</script>',
      '<% select case kind',
      '   case "A" %>',
    ), [[2, 3], [4, 1], [6, 2], [7, 1], [10, 1]]],
    ['JavaScript branches', 'a.js', source(
      'if (a && b) c = d || e;',
      'else if (f) {',
      '} else if (g) { h(); } else { if (i) j(); }',
      'switch (a ? 1 : 2) {',
      "  case 'x': return 1;",
      '  default: return 2;',
      '}',
      'try { k(); } catch (e) { l(); }',
      'for (const x of y) if (x) z();',
      'const options = { default: 3, when: 4 };',
      'while (a && b) { if (c) break; }',
    ), [[1, 2], [2, 1], [3, 2], [5, 1], [6, 1], [8, 1], [9, 1], [11, 1]]],
    ['JavaScript statements over several lines', 'a.ts', source(
      'if (',
      '  a &&',
      '  (b || c)',
      ') {',
      '  save(',
      '    () => {',
      '      if (d) e();',
      '    },',
      '    f ? 1 : 2,',
      '  );',
      '}',
      'const g = h',
      '  ? 1',
      '  : 2;',
      'const i: { j?: string } = k?.l ?? m;',
    ), [[1, 3], [7, 1], [9, 1], [12, 1]]],
    ['ternaries, each one more condition', 'a.js', source(
      'const a = b ? 1 : c ? 2 : 3;',
      'if (d && e) return f ? 1 : 2;',
      'const g = h && i ? 1 : 2;',
    ), [[1, 2], [2, 3], [3, 2]]],
    ['VB ternaries, each one more condition', 'a.bas', source('x = IIf(a, 1, IIf(b, 2, 3))', 'If a Or b Then x = IIf(c, 1, 2)'), [[1, 2], [2, 3]]],
    ['JavaScript text that only looks like code', 'a.js', source(
      '// if (a) b();',
      '/* if (a) {',
      ' * if (b) c();',
      ' */',
      "const a = 'x ? y : z';",
      'const b = `',
      'if (a) b ? c : d',
      '`;',
      "const c = /[(']/.test(d) && e;",
      'if (c) d();',
      'const f = `${g ? 1 : 2}`;',
    ), [[10, 1], [11, 1]]],
    ['JSX', 'a.tsx', source(
      'return (',
      '  <div>',
      "    <p>Don't {name}</p>",
      '    {a && b && (',
      '      <p>terms and conditions</p>',
      '    )}',
      '    {c && <Panel />}',
      '    {d ? <A /> : (',
      '      <B>{e ? 1 : 2}</B>',
      '    )}',
      '  </div>',
      ');',
      'const f = g && (h || i);',
    ), [[4, 2], [7, 1], [8, 1], [9, 1]]],
    ['JSX, each expression on its own line whatever text comes before it', 'a.tsx', source(
      'return (',
      '  <p className={a ? 1 : 2}>',
      '    Late: {b ? 1 : 2}, {c',
      '      && <b>late</b>}',
      '  </p>',
      ');',
    ), [[2, 1], [3, 2]]],
    ['a brace inside an open bracket, which does not end the statement around it', 'a.ts', source(
      'const late = isLate({ a }) ? 1 : 2;',
      'if (blocked({ a }, [{ b }]) || c) d();',
      'save({',
      '  status: e ? 1 : 2,',
      '  run() { if (f) g(); },',
      '  then: () => {',
      '    if (h) i();',
      '  },',
      '}, function () {',
      '  if (j) k();',
      '});',
    ), [[1, 1], [2, 2], [4, 1], [5, 1], [7, 1], [10, 1]]],
    ['C#', 'a.cs', source(
      '#if DEBUG',
      'string p = @"C:\\"; char q = \'"\';',
      'if (a || b) c();',
      'catch (IOException e) when (d) {',
      'var f = g ? 1 : 2;',
      'if (Late(new Order { Total = 1 }) || h) i();',
    ), [[3, 2], [4, 1], [5, 1], [6, 2]]],
    ['PHP', 'a.php', source(
      "<p>If you can't</p>",
      '<?php if ($a and $b): ?>',
      '<b>yes</b>',
      '<?php elseif ($c): # if ($d)',
      'endif; ?>',
    ), [[2, 2], [4, 1]]],
    ['Python', 'a.py', source(
      'if a and (b or',
      '          c):',
      '    """',
      '    if a:',
      '    """',
      'elif d:  # if e:',
      'else:',
      'try:',
      '    x = {',
      "        'if': 1,",
      '    }',
      'except ValueError:',
      'match x:',
      '    case 1:',
      'when = 2',
    ), [[1, 3], [6, 1], [12, 1], [14, 1]]],
    ['Ruby', 'a.rb', source('unless a && b', 'elsif c', 'case d', 'when 1', 'rescue Oops => e', '# if x'), [[1, 2], [2, 1], [4, 1], [5, 1]]],
    ['SQL', 'a.sql', source(
      'IF @a = 1',
      '  AND @b = 2',
      'ELSE IF @c = 3',
      "PRINT 'if'; -- if",
      'SELECT CASE WHEN a = 1 THEN 2 END,',
      '  CASE kind',
      '    WHEN 1 THEN 2',
      '  END',
      'BEGIN CATCH',
      'END CATCH',
      'DROP TABLE IF EXISTS x',
    ), [[1, 2], [3, 1], [5, 1], [7, 1], [9, 1]]],
    ['a language the scanner does not know', 'a.zz', source('if a and b', '# if a', '// if a', '-- if a', '<!-- if a', 'unless c', 'x = "if a"'), [[1, 2], [6, 1]]],
    ['a document, which holds no code', 'a.md', source('If a supplier is late, call them.', 'When they answer, wait.'), []],
  ];
  assert.deepStrictEqual(
    rows.map(([name, path, text]) => [name, decisions(text, path).map((d) => [d.line, d.conditions])]),
    rows.map(([name, , , expected]) => [name, expected]),
  );
});

test('the scanner gives the name and the whole extent of each procedure a file declares', () => {
  const rows = [
    ['VB', 'a.cls', source(
      'Private Declare Function Beep Lib "k" () As Long',
      'Public Function SaveRFQ(ByVal a As Long, _',
      '    ByVal b As Long) As String',
      '  Exit Function',
      'End Function',
      'Property Get Total()',
      'End Property',
      "' Sub Gone()",
      'Sub Last',
      'End Sub',
    ), [['SaveRFQ', 2, 5], ['Total', 6, 7], ['Last', 9, 10]]],
    ['an ASP page with two languages', 'a.asp', source(
      '<% Function Allowed(a)',
      '  If a Then %>',
      '<b>yes</b>',
      '<% End If',
      'End Function %>',
      '<script>',
      'function go() {',
      "  if (x) y('}');",
      '}',
      '</script>',
    ), [['Allowed', 1, 5], ['go', 7, 9]]],
    ['TypeScript', 'a.ts', source(
      'export default async function load<T>(a: { b: T }): Promise<T> {',
      '  const inner = (x: number) => {',
      '    return x;',
      '  };',
      '}',
      'export const save = async (',
      '  a: string,',
      ') => {',
      '  b();',
      '};',
      'const short = (a) => a ? 1 : 2;',
      'const old = function () {',
      '};',
      'class Orders {',
      '  async submit(order: Order): Promise<void> {',
      '    if (a) { b(); }',
      '  }',
      '  static get total() {',
      '  }',
      '}',
      'const limit = max(a, b);',
    ), [['load', 1, 5], ['inner', 2, 4], ['save', 6, 10], ['short', 11, 11], ['old', 12, 13], ['submit', 15, 17], ['total', 18, 19]]],
    ['functions returned, passed to a call, and curried', 'a.ts', source(
      'export function poller(store, dev): () => Promise<void> {',
      '  return async () => {',
      '    if (store.closed) return;',
      '  };',
      '}',
      'export const POST = auth(async (req) => {',
      '  if (!req.ok) return deny();',
      '});',
      "app.get('/orders', limit(5), function (req, res) {",
      '  res.end();',
      '});',
      'const log = (store) =>',
      '  (next) =>',
      '    (action) => {',
      '      next(action);',
      '    };',
      'orders.filter((o) => o.late).catch(() => {});',
    ), [['poller', 1, 5], ['auth', 6, 8], ['get', 9, 11], ['log', 12, 16], ['filter', 17, 17], ['catch', 17, 17]]],
    ['C# functions passed to a call', 'a.cs', source(
      'app.MapPost("/orders", async (Order o) =>',
      '{',
      '  if (o.Late) return Refuse();',
      '});',
    ), [['MapPost', 1, 4]]],
    ['C#', 'a.cs', source(
      'public class Orders',
      '{',
      '  public async Task<List<int>> Submit(Order order)',
      '  {',
      '    if (a) { return new List<int>(); }',
      '    foreach (var x in y) { }',
      '  }',
      '  private int Total() => a ? 1 : 2;',
      '  public abstract void Nothing();',
      '  public Orders(int a) : base(a) { }',
      '}',
    ), [['Submit', 3, 7], ['Total', 8, 8], ['Orders', 10, 10]]],
    ['Java', 'A.java', source('@Override', 'public int total(List<String> a) throws Oops {', '  return 1;', '}'), [['total', 2, 4]]],
    ['PHP', 'a.php', source('<?php', 'class A {', '  public function total(array $a): int', '  {', "    return '}';", '  }', '}'), [['total', 3, 6]]],
    ['Python', 'a.py', source('class A:', '    async def total(self,', '            a):', '        if a:', '            pass', '', '        return 1', '', '    def rest(self): pass', 'x = 1'), [['total', 2, 7], ['rest', 9, 9]]],
    ['SQL', 'a.sql', source('CREATE PROCEDURE [dbo].[New_Recommendation]', '  @a int', 'AS', 'IF @a = 1 PRINT 1', 'GO', 'CREATE OR ALTER FUNCTION total() RETURNS int AS', 'BEGIN', '  RETURN 1', 'END', 'ALTER TRIGGER dbo.watch ON orders AS', 'PRINT 2'), [['New_Recommendation', 1, 4], ['total', 6, 9], ['watch', 10, 11]]],
  ];
  assert.deepStrictEqual(
    rows.map(([name, path, text]) => [name, procedures(text, path).map((p) => [p.name, p.from, p.to])]),
    rows.map(([name, , , expected]) => [name, expected]),
  );
});

test('a call line names the procedure of the same file it calls, when that procedure decides something', () => {
  const rows = [
    ['VB', 'a.cls', source(
      'Function Save() As String',
      '  UpdateCriteria 1, 2',
      '  Call UpdateCriteria(1)',
      '  x = UpdateCriteria(1)',
      '  objOther.UpdateCriteria 1',
      '  Plain 1',
      "  sLog \"UpdateCriteria\" ' UpdateCriteria",
      'End Function',
      'Function UpdateCriteria(a)',
      '  If a Then UpdateCriteria = 1',
      'End Function',
      'Sub Plain(a)',
      'End Sub',
    ), [[2, 'UpdateCriteria'], [3, 'UpdateCriteria'], [4, 'UpdateCriteria']]],
    ['JavaScript', 'a.jsx', source(
      'function check(a) {',
      '  return a ? 1 : 2;',
      '}',
      'class Orders {',
      '  submit() { this.refuse(check(1)); other.check(2); }',
      '  refuse(a) { if (a) throw a; }',
      '}',
      'const Panel = (a) => a ? 1 : 2;',
      'const page = () => <Panel />;',
    ), [[5, 'refuse'], [5, 'check'], [9, 'Panel']]],
    ['a function passed to a call, which no other call to that name reaches', 'a.js', source('on(() => { if (a) b(); });', 'on(c);'), []],
    ['SQL', 'a.sql', source('CREATE PROC outer_one AS', 'EXEC dbo.inner_one 1', 'GO', 'CREATE PROC inner_one AS', 'IF 1 = 1 PRINT 1'), [[2, 'inner_one']]],
  ];
  assert.deepStrictEqual(
    rows.map(([name, path, text]) => [name, calls(text, path).map((c) => [c.line, c.call])]),
    rows.map(([name, , , expected]) => [name, expected]),
  );
});

const SUBMIT = E + 'ev.order-service.submit.json';
const SERVICE = 'src/orders/order-service.js';
const OPEN = '.feature-map/exploration/tasks/task.f0f23454.json';
const entry = (line, rest) => ({ path: SERVICE, line, ...rest });
function errorsOn(dir, id) {
  const { out } = fmap(dir, 'validate');
  assert.match(out, /^\d+ record\(s\): \d+ error\(s\), \d+ warning\(s\)\.$/m, 'validate finished');
  return out.split('\n').filter((l) => l.startsWith('ERROR') && l.includes(`/${id}.json: `)).map((l) => l.slice(l.indexOf('.json: ') + 7));
}

test('each entry of paths names a line of a cited file once, and one thing that accounts for it', () => {
  const dir = copy();
  const threshold = 'rule.order.approval-threshold';
  const means = 'An order above the threshold waits for approval.';
  const rows = [
    ['a task that fmap compact deleted', [entry(7, { task: 'task.gone' }), entry(8, { technical: 'Guards an empty list.' })], []],
    ['a rule whose claim rests on the line', [entry(11, { record: threshold, means })], []],
    ['nothing that accounts for it', [entry(7)], ['paths[0]: give exactly one of record, the record that describes the path, task, the open task that will, or technical, why the path means nothing to the business.']],
    ['two things', [entry(7, { task: 'task.gone', technical: 'Guards an empty list.' })], ['paths[0]: give exactly one of record, the record that describes the path, task, the open task that will, or technical, why the path means nothing to the business.']],
    ['no such record', [entry(7, { record: 'flow.nope', means })], ['paths[0].record: "flow.nope" does not exist. Create the record or correct the id.']],
    ['a record no evidence can claim', [entry(7, { record: 'ev.order-service.submit', means })], [/^paths\[0\]\.record: "ev\.order-service\.submit" is a evidence; this place takes a /]],
    ['a record with no meaning', [entry(11, { record: threshold })], [`paths[0].means: say in one sentence what happens on this path, as ${threshold} describes it.`]],
    ['one line twice', [entry(7, { technical: 'a' }), entry(7, { technical: 'b' })], [`paths[1]: repeats line 7 of ${SERVICE}, which paths[0] accounts for. Delete one of them.`]],
    ['a file no source cites', [{ path: 'src/shared/rules.js', line: 4, technical: 'a' }], ['paths[0].path: no source of this evidence cites src/shared/rules.js. Correct the path, or add the source the line is in.']],
    ['a rule the evidence does not claim', [entry(7, { record: 'rule.supplier.active', means })], [`paths[0].record: this evidence makes no claim on rule.supplier.active. Add the claim that line 7 of ${SERVICE} supports, or name the record the line does support.`]],
  ];
  const wrong = rows.map(([name, paths, expected]) => {
    edit(dir, SUBMIT, (e) => void (e.paths = paths));
    const got = errorsOn(dir, 'ev.order-service.submit');
    return got.length === expected.length && expected.every((x, i) => (x instanceof RegExp ? x.test(got[i]) : x === got[i])) ? null : { name, got };
  });
  assert.deepStrictEqual(wrong.filter(Boolean), []);
  edit(dir, SUBMIT, (e) => {
    e.claims[2].rests_on = ['APPROVAL_THRESHOLD'];
    e.paths = [entry(11, { record: threshold, means })];
  });
  assert.deepStrictEqual(errorsOn(dir, 'ev.order-service.submit'), [`paths[0].record: the claim on ${threshold} rests on no source that holds line 11 of ${SERVICE}. Add line 11 to the lines of a source the claim rests on, or cite it as a source and name that source in the claim's rests_on.`]);
});

test('an entry of paths names a line that holds a decision or a call at the evidence commit', () => {
  const { dir, commit } = savingRepo();
  cites(dir, 'ev.save.read', [{ path: 'src/save.js', lines: '3' }], { paths: [{ path: 'src/save.js', line: 3, technical: 'a' }, { path: 'src/save.js', line: 4, technical: 'calls check' }] });
  edit(dir, SUBMIT, (e) => void (e.paths = [entry(7, { technical: 'a' }), entry(9, { technical: 'b' })]));
  fs.writeFileSync(path.join(dir, SERVICE), '');
  const head = commit('the code went away');
  const { commit: base } = read(dir, SUBMIT);
  assert.notStrictEqual(base, head);
  assert.deepStrictEqual(errorsOn(dir, 'ev.order-service.submit'), [`paths[1].line: line 9 of ${SERVICE} at ${base.slice(0, 7)} starts no decision and no call that fmap finds. Run "fmap paths ev.order-service.submit" to list the lines that do.`]);
  assert.deepStrictEqual(errorsOn(dir, 'ev.save.read'), []);
});

function cites(dir, id, sources, rest = {}) {
  write(dir, `${E}${id}.json`, {
    schema_version: SCHEMA_VERSION, id, kind: 'evidence', type: 'source_trace', commit: git(dir, 'rev-parse', 'HEAD'), sources,
    claims: [{ record: 'feat.supplier.suspend', claim: 'It is saved.' }], method: 'Read the source', observed_at: '2026-10-14T09:00:00Z', ...rest,
  });
}
function listed(dir, id) {
  const { code, out } = fmap(dir, 'paths', id);
  const lines = [...out.matchAll(/^ +(\d+) {2}([^:]*): /gm)].map((m) => [Number(m[1]), m[2]]);
  assert.strictEqual(code, lines.some(([, by]) => by === 'NOT ACCOUNTED FOR') ? 2 : 0, out);
  return lines;
}
const open = (...lines) => lines.map((line) => [line, 'NOT ACCOUNTED FOR']);

const SAVE = source(
  'if (process.env.OFF) process.exit();',
  'function save(order) {',
  '  if (!order) return null;',
  '  const ok = check(order);',
  '  return ok;',
  '}',
  'function check(order) {',
  '  return order.total > 10 && order.open ? 1 : 0;',
  '}',
);
function savingRepo() {
  const r = repo();
  fs.writeFileSync(path.join(r.dir, 'src/save.js'), SAVE);
  fs.writeFileSync(path.join(r.dir, 'src/logo.js'), 'if (a) b();\0');
  r.commit('a file that saves');
  return r;
}

test('fmap paths prints the decision and call lines of the cited code by procedure, with what accounts for each, and exits 2 until all are', () => {
  const { dir, base } = repo();
  const entries = [entry(7, { record: 'flow.order.submit', means: 'An inactive supplier is refused.' }), entry(11, { technical: 'Names the status.' })];
  edit(dir, SUBMIT, (e) => void (e.paths = entries));
  const r = fmap(dir, 'paths', 'feat.order.submit');
  assert.deepStrictEqual([r.code, r.out], [2, [
    `${SERVICE} @${base.slice(0, 7)} submitOrder (lines 6-14)`,
    "  7  flow.order.submit: if (!isSupplierActive(supplier)) throw new Error('SUPPLIER_NOT_ACTIVE')",
    "  8  NOT ACCOUNTED FOR: if (!order.lines || order.lines.length === 0) throw new Error('EMPTY_ORDER') (2 conditions)",
    "  11  technical (Names the status.): order.status = total > APPROVAL_THRESHOLD ? 'pending_approval' : 'submitted'",
    '',
    '2 of 3 paths accounted for',
    '',
  ].join('\n')]);
  const json = fmap(dir, 'paths', 'feat.order.submit', '--json');
  assert.deepStrictEqual([json.code, JSON.parse(json.stdout)], [2, {
    'ev.order-service.submit': [{ entry: { path: SERVICE, line: 8 }, text: "if (!order.lines || order.lines.length === 0) throw new Error('EMPTY_ORDER')" }],
  }]);
  const completed = { ...JSON.parse(json.stdout)['ev.order-service.submit'][0].entry, technical: 'Guards an empty list.' };
  const added = fmap(dir, 'set', 'ev.order-service.submit', 'paths+', JSON.stringify(completed), '--json');
  assert.deepStrictEqual([added.out, read(dir, SUBMIT).paths.at(-1)], ['Set paths+ of ev.order-service.submit.\n', entry(8, { technical: 'Guards an empty list.' })]);
  const all = fmap(dir, 'paths', 'ev.order-service.submit');
  assert.deepStrictEqual([all.code, all.out.trim().split('\n').pop()], [0, '3 of 3 paths accounted for']);
  assert.deepStrictEqual(JSON.parse(fmap(dir, 'paths', 'feat.order.submit', '--json').stdout), {});
});

test('an entry accounts for its line only while it names an open exploration task', () => {
  const { dir } = repo();
  const eighth = (task, state) => {
    edit(dir, SUBMIT, (e) => void (e.paths = [entry(7, { technical: 'a' }), entry(8, { task }), entry(11, { technical: 'b' })]));
    edit(dir, OPEN, (t) => void (t.state = state));
    return fmap(dir, 'paths', 'feat.order.submit').out.split('\n').find((l) => l.startsWith('  8  ')).split(': ')[0];
  };
  assert.deepStrictEqual([['task.gone', 'queued'], ['rule.supplier.active', 'queued'], ['task.f0f23454', 'complete'], ['task.f0f23454', 'queued']].map(([task, state]) => eighth(task, state)), [
    '  8  NOT ACCOUNTED FOR (task.gone does not exist)',
    '  8  NOT ACCOUNTED FOR (rule.supplier.active is not a task)',
    '  8  NOT ACCOUNTED FOR (task.f0f23454 is complete)',
    '  8  task.f0f23454',
  ]);
  const all = fmap(dir, 'paths', 'feat.order.submit');
  assert.deepStrictEqual([all.code, all.out.trim().split('\n').pop()], [0, '3 of 3 paths accounted for']);
});

test('fmap paths refuses a record that is no feature and no evidence, and a map outside Git', () => {
  const dir = copy();
  const refused = (id) => { const r = fmap(dir, 'paths', id); return [r.code, r.out]; };
  assert.deepStrictEqual(refused('rule.supplier.active'), [1, 'Usage: fmap paths <feature id or evidence id> [--json]. The evidence is a source_trace that no later evidence supersedes.\n']);
  const [code, out] = refused('feat.order.submit');
  assert.strictEqual(code, 1);
  assert.match(out, /^fmap paths reads the cited code from Git, and .* is not a Git repository\.\n$/);
});

test('a source brings in the whole of each procedure its lines touch, its lines alone outside one, and the whole file when it names neither', () => {
  const { dir } = savingRepo();
  const save = (rest) => ({ path: 'src/save.js', ...rest });
  const rows = [
    ['a line of a procedure', [save({ lines: '3' })], open(3, 4)],
    ['lines that start above a procedure', [save({ lines: '1-3' })], open(1, 3, 4)],
    ['a line outside a procedure', [save({ lines: '1' })], open(1)],
    ['a procedure by name', [save({ symbol: 'check' })], open(8)],
    ['a whole file', [save()], open(1, 3, 8)],
    ['a call and the procedure it calls', [save({ lines: '3' }), save({ lines: '7' })], open(3, 8)],
    ['a folder', [{ path: 'src', symbol: 'save' }], []],
    ['a binary file', [{ path: 'src/logo.js' }], []],
    ['a file Git does not hold', [{ path: 'src/gone.js' }], []],
  ];
  assert.deepStrictEqual(rows.map(([name, sources]) => {
    cites(dir, 'ev.save.read', sources);
    return [name, listed(dir, 'ev.save.read')];
  }), rows.map(([name, , expected]) => [name, expected]));
});

test('an entry accounts for its line in all the evidence on the same records that read the same version of the file', () => {
  const { dir, commit } = savingRepo();
  const sources = [{ path: 'src/save.js', lines: '3' }];
  cites(dir, 'ev.save.read', sources);
  const technical = { path: 'src/save.js', line: 3, technical: 'a' };
  const absent = { claims: [{ record: 'feat.supplier.suspend', claim: 'It does not check the date.', absence: true }] };
  const rows = [
    ['evidence that claims only an absence adds no line of its own, and its entries count', () => cites(dir, 'ev.save.too', [{ path: 'src/save.js' }], { ...absent, paths: [technical] }), [[3, 'technical (a)'], ...open(4)]],
    ['evidence at a later commit with the same file', () => {
      commit('map');
      cites(dir, 'ev.save.too', sources, { paths: [technical] });
    }, [[3, 'technical (a)'], ...open(4)]],
    ['evidence at a later commit with another version of the file', () => {
      fs.appendFileSync(path.join(dir, 'src/save.js'), '\n');
      commit('a blank line');
      cites(dir, 'ev.save.too', sources, { paths: [technical] });
    }, open(3, 4)],
    ['evidence on another record', () => cites(dir, 'ev.save.too', sources, { commit: read(dir, `${E}ev.save.read.json`).commit, paths: [technical], claims: [{ record: 'feat.supplier.register', claim: 'It is saved.' }] }), open(3, 4)],
  ];
  assert.deepStrictEqual(rows.map(([name, change]) => {
    change();
    return [name, listed(dir, 'ev.save.read')];
  }), rows.map(([name, , expected]) => [name, expected]));
});

test('evidence of another repository is read from a checkout beside the source, and the code Git cannot read is named', () => {
  const top = tmp();
  const { dir: made } = repo();
  const dir = path.join(top, 'app');
  fs.cpSync(made, dir, { recursive: true });
  const site = path.join(top, 'site');
  const url = 'https://example.com/site.git';
  fs.mkdirSync(path.join(site, 'src'), { recursive: true });
  fs.writeFileSync(path.join(site, 'src/save.js'), SAVE);
  git(site, 'init', '-q');
  git(site, 'remote', 'add', 'origin', url);
  git(site, 'add', '-A');
  git(site, 'commit', '-q', '-m', 'site');
  const commit = git(site, 'rev-parse', 'HEAD');
  const sources = [{ path: 'src/save.js', lines: '3' }];
  const run = (rest) => {
    cites(dir, 'ev.save.read', sources, { repository: url, commit, ...rest });
    const r = fmap(dir, 'paths', 'ev.save.read');
    return [r.code, r.out.split('\n').filter((l) => /^(WARNING|\d+ of|\S+ @)/.test(l))];
  };
  assert.deepStrictEqual(run(), [2, [`src/save.js @${commit.slice(0, 7)} of ${url} save (lines 2-6)`, '0 of 2 paths accounted for']]);
  const away = path.join(tmp(), 'source');
  git(dir, 'worktree', 'add', '-q', away, 'HEAD');
  assert.match(fmap(dir, 'paths', 'ev.save.read', '--source', away).out, /\n0 of 2 paths accounted for/, 'a worktree finds the checkouts beside its main checkout');
  const other = 'https://example.com/other.git';
  assert.deepStrictEqual(run({ repository: other }), [0, [`WARNING ev.save.read: its paths were not checked. No folder beside the source repository is a checkout of ${other}.`, '0 of 0 paths accounted for']]);
  assert.deepStrictEqual(run({ repository: undefined, commit: PLACEHOLDER }), [0, [`WARNING ev.save.read: its paths were not checked. Git finds no commit 1111111 in the source repository.`, '0 of 0 paths accounted for']]);
  const head = git(dir, 'rev-parse', 'HEAD');
  assert.deepStrictEqual(run({ repository: undefined, commit: head, sources: [{ path: 'src/gone.js' }, { path: 'src/shared' }] }), [0, [`WARNING ev.save.read: its paths were not checked. Commit ${head.slice(0, 7)} holds no file src/gone.js.`, '0 of 0 paths accounted for']]);
  assert.deepStrictEqual(run({ commit: PLACEHOLDER }), [0, [`WARNING ev.save.read: its paths were not checked. The checkout of ${url} beside the source repository does not hold commit 1111111.`, '0 of 0 paths accounted for']]);
});

test('an exploration task that live evidence names for a line is not completed until that entry names something else', () => {
  const { dir } = repo();
  fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture');
  const add = (target, ...args) => fmap(dir, 'task', 'add', '--target', target, '--work', 'discover', '--objective', `Read ${target}`, ...args).out.match(/task\.[a-z0-9-]+/)[0];
  const id = add('src/shared', '--scope', 'src/shared', '--importance', '5');
  edit(dir, SUBMIT, (e) => {
    e.paths[0] = entry(7, { task: id });
    e.paths[1] = entry(8, { task: id });
  });
  assert.match(fmap(dir, 'task', 'next').out, new RegExp(`Claimed ${id}`));
  const run = (...args) => { const r = fmap(dir, 'task', ...args); return [r.code, r.out]; };
  const refused = [1, [
    `${id} still accounts for 2 lines of code, and a complete task accounts for none:`,
    `- ev.order-service.submit paths.0: ${SERVICE}:7`,
    `- ev.order-service.submit paths.1: ${SERVICE}:8`,
    'Replace each entry with the record that describes the path, or with another open task, as in fmap set <evidence id> paths.<n> \'{"path": "<path>", "line": <line>, "record": "<record id>", "means": "<what happens on this path>"}\' --json.',
    '',
  ].join('\n')];
  assert.deepStrictEqual(run('done', id, '--done', 'Read it'), refused);
  assert.deepStrictEqual(run('close', id, '--done', 'Read it'), refused);
  for (const state of ['tracing', 'verifying', 'reconciled']) run('set', id, '--state', state);
  assert.deepStrictEqual(run('set', id, '--state', 'complete'), refused);
  fmap(dir, 'ignore', 'src/shared');
  assert.match(run('next')[1], new RegExp(`^Resuming ${id}`), 'the ignore list does not complete it either');
  edit(dir, OPEN, (t) => Object.assign(t, { state: 'complete', evidence: ['ev.order-service.submit'] }));
  const set = (n, rest) => fmap(dir, 'set', 'ev.order-service.submit', `paths.${n}`, JSON.stringify(entry(n + 7, rest)), '--json').out;
  const replaced = 'Set paths.N of ev.order-service.submit.\n';
  assert.deepStrictEqual([set(0, { record: 'flow.order.submit', means: 'It is refused.' }), set(1, { technical: 'A guard.' })], [0, 1].map((n) => replaced.replace('N', n)), 'evidence of a complete task takes the new entries');
  assert.match(run('next')[1], new RegExp(`^Closed ${id}`));
});

function tracing(dir) {
  fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture');
  const added = fmap(dir, 'task', 'add', '--target', 'feat.order.submit', '--work', 'trace', '--objective', 'Trace it', '--importance', '5');
  assert.strictEqual(added.code, 0, added.out);
  const id = added.out.match(/task\.[a-z0-9-]+/)[0];
  assert.match(fmap(dir, 'task', 'next').out, new RegExp(`Claimed ${id}`));
  return id;
}
const ACTIVE = E + 'ev.shared-rules.supplier-active.json';
const SUBMITTING = F + 'feat.order.submit.json';
const accounted = [
  entry(7, { record: 'flow.order.submit', means: 'An inactive supplier is refused.' }),
  entry(8, { record: 'flow.order.submit', means: 'An order with no lines is refused.' }),
  entry(11, { record: 'rule.order.approval-threshold', means: 'An order above the threshold waits for approval.' }),
];
function finishTrace(dir) {
  edit(dir, SUBMIT, (e) => void (e.paths = accounted));
  edit(dir, ACTIVE, (e) => {
    e.sources.length = 1;
    e.claims[0].always = true;
  });
  edit(dir, SUBMITTING, (f) => void (f.entry_points[1].called_by = 'src/portal/routes.js, with the order in the body.'));
}

test('a trace task is not done while a cited decision is unaccounted for, a rule cites no condition, an api entry point has no caller, no evidence is new, or nobody else read it, and one refusal names them all', () => {
  const { dir } = repo();
  edit(dir, SUBMIT, (e) => void delete e.paths);
  edit(dir, ACTIVE, (e) => void (e.sources.length = 1));
  edit(dir, SUBMITTING, (f) => void delete f.entry_points[1].called_by);
  const id = tracing(dir);
  const refused = [
    `${id} traces feat.order.submit, and is not finished.`,
    '',
    `No evidence on this feature was saved since the task was claimed at ${read(dir, `.feature-map/exploration/tasks/${id}.json`).claimed_at}.`,
    'Records written before that do not count as the work of this task. Read the code again, correct the records, and write the evidence.',
    '',
    '3 lines of the cited code decide something, and nothing accounts for them:',
    `- ${SERVICE}:7  if (!isSupplierActive(supplier)) throw new Error('SUPPLIER_NOT_ACTIVE')`,
    `- ${SERVICE}:8  if (!order.lines || order.lines.length === 0) throw new Error('EMPTY_ORDER')`,
    `- ${SERVICE}:11  order.status = total > APPROVAL_THRESHOLD ? 'pending_approval' : 'submitted'`,
    'Give each an entry in the paths of the evidence that cites it, with fmap set <evidence id> paths+ \'<entry>\' --json: the record that describes the path and what it means, the open task that will describe it, or why it is technical. fmap paths feat.order.submit lists every line, and fmap paths feat.order.submit --json prints entries to complete.',
    '',
    '1 rule cites no line that decides anything, so nothing shows when it applies: rule.supplier.active.',
    'Cite the line that tests the condition as a source the claim on the rule rests on. When the rule holds on every path, run fmap set <evidence id> claims.<n>.always true --json.',
    '',
    '1 entry point of type api does not say what calls it: entry.order.submit.api.',
    'Search for its callers, then run fmap set feat.order.submit entry_points.<entry point id>.called_by "<what calls it, and with which values, or what you searched when nothing does>".',
    '',
    '1 record waits for a second reader: feat.order.submit.',
    `Have an agent that did not write them try to break each, as protocols/second-reader.md says. Record what it found with fmap task verdict ${id} <record id> <holds|corrected|doubtful> --note "<the case tried, and the code that settles it>". When nobody else can read them, complete the task with --no-second-reader "<why>".`,
    '',
  ].join('\n');
  const done = (...args) => { const r = fmap(dir, 'task', 'done', id, '--done', 'Traced it', ...args); return [r.code, r.out]; };
  assert.deepStrictEqual(done(), [1, refused]);
  assert.deepStrictEqual(done('--force'), [1, refused]);
  assert.match(fmap(dir, 'task', 'set', id, '--state', 'complete').out, new RegExp(`Finish it with "fmap task done ${id}"`));
  finishTrace(dir);
  fmap(dir, 'task', 'verdict', id, 'feat.order.submit', 'holds', '--note', 'An order of exactly 10 000 is submitted, order-service.js:11.');
  assert.match(done()[1], new RegExp(`^${id} is complete`));
});

test('closing a trace task holds its feature to its paths and conditions, and is refused while the feature keeps an empty page', () => {
  const { dir } = repo();
  edit(dir, SUBMIT, (e) => void delete e.paths);
  edit(dir, ACTIVE, (e) => void (e.sources.length = 1));
  edit(dir, SUBMITTING, (f) => void delete f.entry_points[1].called_by);
  const id = fmap(dir, 'task', 'add', '--target', 'feat.order.submit', '--work', 'trace', '--objective', 'Trace it').out.match(/task\.[a-z0-9-]+/)[0];
  const close = () => fmap(dir, 'task', 'close', id, '--done', 'Traced it');
  const refused = close();
  assert.strictEqual(refused.code, 1);
  assert.deepStrictEqual(refused.out.split('\n').filter((l) => /^\d/.test(l)), [
    '3 lines of the cited code decide something, and nothing accounts for them:',
    '1 rule cites no line that decides anything, so nothing shows when it applies: rule.supplier.active.',
  ], 'closing asks for no caller of the api entry point');
  edit(dir, SUBMITTING, (f) => void (f.knowledge.assessment = 'discovered'));
  assert.deepStrictEqual([close().code, close().out], [1, `${id} traces feat.order.submit, whose manual page is still empty. Trace it: claim the task with "fmap task next", and finish it with "fmap task done ${id}". When the product no longer does this, run fmap set feat.order.submit lifecycle.status removed, then close the task again.\n`]);
  edit(dir, SUBMITTING, (f) => void (f.lifecycle.status = 'removed'));
  assert.strictEqual(close().code, 0);
});

test('a trace task whose cited code holds no path is refused, done or closed, until --no-paths says why the code decides nothing', () => {
  const { dir } = repo();
  const id = tracing(dir);
  finishTrace(dir);
  const constant = (e) => {
    e.sources = [e.sources[0]];
    e.claims[2].always = true;
    delete e.paths;
  };
  edit(dir, SUBMIT, constant);
  const run = (...args) => { const r = fmap(dir, 'task', ...args); return [r.code, r.out]; };
  const refused = (...unread) => [1, [
    `${id} traces feat.order.submit, and is not finished.`,
    '',
    'The cited code holds no line that decides anything, so there is no path to account for.',
    ...unread,
    'Cite the code that decides what happens. When none of the code does, run the command again with --no-paths "<why the code decides nothing>".',
    '',
  ].join('\n')];
  const done = ['done', id, '--done', 'Traced it', '--no-second-reader', 'A test'];
  assert.deepStrictEqual(run(...done), refused());
  assert.deepStrictEqual(run('close', id, '--done', 'Traced it'), refused());
  assert.deepStrictEqual(run(...done, '--no-paths'), [1, '--no-paths says why the cited code decides nothing.\n']);
  edit(dir, SUBMIT, (e) => void (e.commit = PLACEHOLDER));
  assert.deepStrictEqual(run(...done), refused(`- ev.order-service.submit: Git finds no commit 1111111 in the source repository.`));
  assert.strictEqual(run(...done, '--no-paths', 'It only names the threshold.')[0], 0);
  assert.strictEqual(read(dir, `.feature-map/exploration/tasks/${id}.json`).no_paths, 'It only names the threshold.');
  const again = run('add', '--target', 'feat.order.submit', '--work', 'trace', '--objective', 'Trace it again')[1].match(/task\.[a-z0-9-]+/)[0];
  assert.strictEqual(run('close', again, '--done', 'Traced it', '--no-paths', 'It only names the threshold.')[0], 0);
  assert.strictEqual(read(dir, `.feature-map/exploration/tasks/${again}.json`).no_paths, 'It only names the threshold.');
});

test('a trace task is not done while its records hold too few words for the paths they account for, or other exploration tasks hold most of the paths, and coverage says so', () => {
  const { dir, commit } = repo();
  fs.writeFileSync(path.join(dir, 'src/many.js'), source('function many(a) {', ...Array.from({ length: 58 }, (_, i) => `  if (a === ${i}) return ${i};`), '}'));
  commit('a file that decides 58 things');
  finishTrace(dir);
  const id = tracing(dir);
  const paths = (held, rest) => Array.from({ length: 58 }, (_, i) => ({ path: 'src/many.js', line: i + 2, ...(i < held ? rest : { technical: 'a' }) }));
  const flow = { record: 'flow.order.submit', means: 'The order is submitted.' };
  const later = { task: 'task.f0f23454' };
  const thin = [
    'The records of feat.order.submit hold 30 sentences for 61 paths, too few to say what each path does:',
    '- flow.order.submit: 60 paths, 10 sentences',
    'The manual never shows the means of an entry, so a reader learns only what the record says. Write what happens on each path into the record its entry names, or into a rule or outcome of its own, and name that one.',
  ];
  const deferred = [
    'Other tasks hold 31 of the 61 paths, so most of feat.order.submit is not traced:',
    '- task.f0f23454: 31 paths',
    'Follow those paths now, write what each does into a record, and name that record in the entry. Leave to other tasks only the smaller part that this one will not follow.',
  ];
  const rows = [
    ['two paths for each sentence', paths(57, flow), null, []],
    ['one path more', paths(58, flow), thin, ['- Submit Purchase Order (`feat.order.submit`): its records hold 30 sentences for 61 paths, too few to say what each path does.']],
    ['just under half the paths in another task', paths(30, later), null, []],
    ['just over half the paths in another task', paths(31, later), deferred, ['- Submit Purchase Order (`feat.order.submit`): other tasks hold 31 of its 61 paths, so most of it is not traced.']],
  ];
  const listedFor = () => fmap(dir, 'coverage').out.split('## Paths not accounted for\n\n')[1].split('\n\n## ')[0].split('\n').filter((l) => l.includes('feat.order.submit'));
  assert.deepStrictEqual(rows.map(([name, entries]) => {
    cites(dir, 'ev.many.read', [{ path: 'src/many.js', symbol: 'many' }], { claims: [{ record: 'feat.order.submit', claim: 'It decides.' }], paths: entries });
    const listed = listedFor();
    const { out } = fmap(dir, 'task', 'done', id, '--done', 'Traced it', '--no-second-reader', 'A test');
    if (out.startsWith(`${id} traces`)) return [name, out.trim().split('\n').slice(2), listed];
    assert.match(out, new RegExp(`^${id} is complete`, 'm'));
    edit(dir, `.feature-map/exploration/tasks/${id}.json`, (t) => void (t.state = 'tracing'));
    return [name, null, listed];
  }), rows.map(([name, , said, listed]) => [name, said, listed]));
});

test('a rule shows its condition when a source one claim rests on holds a decision, when a claim says it always holds, or when its code cannot be read', () => {
  const dir = path.join(tmp(), 'app');
  fs.cpSync(repo().dir, dir, { recursive: true });
  finishTrace(dir);
  const id = tracing(dir);
  const done = (...args) => fmap(dir, 'task', 'done', id, '--done', 'Traced it', '--no-second-reader', 'A test', ...args);
  const rows = [
    ['the source its claim rests on holds a decision', { rests_on: ['submitOrder'] }, true],
    ['the source its claim rests on holds none', { rests_on: ['APPROVAL_THRESHOLD'] }, false],
    ['its claim says it always holds', { rests_on: ['APPROVAL_THRESHOLD'], always: true }, true],
    ['its one claim is of an absence', { absence: true }, true],
  ];
  assert.deepStrictEqual(rows.map(([name, rest]) => {
    edit(dir, SUBMIT, (e) => {
      e.claims[2] = { record: e.claims[2].record, claim: e.claims[2].claim, ...rest };
      e.paths = accounted.slice(0, 2);
    });
    const { out } = done();
    assert.match(out, /1 line of the cited code decides something/, `${name}: ${out}`);
    return [name, !/cites no line that decides anything/.test(out)];
  }), rows.map(([name, , shown]) => [name, shown]));
  const other = 'https://example.com/other.git';
  edit(dir, SUBMIT, (e) => {
    e.claims[2] = { record: e.claims[2].record, claim: e.claims[2].claim, rests_on: ['APPROVAL_THRESHOLD'] };
    e.repository = other;
  });
  const unread = done('--no-paths', 'The code is elsewhere.');
  assert.deepStrictEqual([unread.code, unread.out.split('\n').filter((l) => /^WARNING ev/.test(l))], [0, [`WARNING ev.order-service.submit: its paths were not checked. No folder beside the source repository is a checkout of ${other}.`]]);
});

test('a claim that says a rule always holds draws a warning when the lines it rests on decide something', () => {
  const { dir } = repo();
  const at = '.feature-map/evidence/ev.order-service.submit.json: claims[2].always: ';
  const rows = [
    ['every source, one of which decides', { always: true }, [`WARNING ${at}line 7 of ${SERVICE} decides something, so the rule may have a condition. When it has one, say it in the rule, and run fmap set ev.order-service.submit claims.2.always null --json. When it has none, let the claim rest only on lines that decide nothing.`]],
    ['a source that decides nothing', { always: true, rests_on: ['APPROVAL_THRESHOLD'] }, []],
    ['the same source, with no mark', {}, []],
  ];
  assert.deepStrictEqual(rows.map(([name, rest]) => {
    edit(dir, SUBMIT, (e) => {
      delete e.paths;
      e.claims[2] = { record: e.claims[2].record, claim: e.claims[2].claim, ...rest };
    });
    return [name, fmap(dir, 'validate').out.split('\n').filter((l) => l.includes('.always: '))];
  }), rows.map(([name, , expected]) => [name, expected]));
});

test('a trace task holds its work to evidence saved since it was claimed, until it goes back to the queue', () => {
  const { dir } = repo();
  finishTrace(dir);
  const id = tracing(dir);
  const file = `.feature-map/exploration/tasks/${id}.json`;
  const done = () => fmap(dir, 'task', 'done', id, '--done', 'Traced it', '--no-second-reader', 'A test').out;
  const claimed = read(dir, file).claimed_at;
  assert.match(claimed, /^\d{4}-\d\d-\d\dT/);
  assert.match(fmap(dir, 'task', 'next').out, /^Resuming/);
  assert.strictEqual(read(dir, file).claimed_at, claimed, 'resuming keeps the time of the claim');
  assert.match(done(), /No evidence on this feature was saved since/);
  fmap(dir, 'task', 'set', id, '--state', 'blocked', '--stop-reason', 'Waiting');
  fmap(dir, 'task', 'set', id, '--state', 'queued');
  assert.ok(!('claimed_at' in read(dir, file)));
  fmap(dir, 'task', 'next');
  edit(dir, file, (t) => void delete t.claimed_at);
  assert.match(done(), new RegExp(`^${id} is complete`), 'an older fmap claimed it');
});

test('fmap task verdict refuses a task that is no trace, a record outside its feature, an unknown verdict, a blank note, and a doubt that no open exploration task will settle', () => {
  const { dir } = repo();
  const id = tracing(dir);
  const rows = [
    [[id, 'rule.nope', 'holds', 'x'], 'No record has the id "rule.nope".\n'],
    [[id, 'ev.order-service.submit', 'holds', 'x'], 'ev.order-service.submit is not feat.order.submit, or one of its workflows, rules, or outcomes, so a verdict on it says nothing about this trace.\n'],
    [['task.f0f23454', 'feat.order.expire-stale', 'holds', 'x'], 'task.f0f23454 does not trace a feature, and only such a task takes verdicts.\n'],
    [[id, 'rule.supplier.active', 'holds', ' '], '--note says the case tried, and the code that settles it.\n'],
    [[id, 'rule.supplier.active', 'fine', 'x'], 'A verdict is holds, corrected, or doubtful.\n'],
    [[id, 'rule.supplier.active', 'doubtful', 'The status may be blank.'], 'A doubtful verdict needs an open task that will settle it. Run fmap task add --target rule.supplier.active --work <review, verify, or reinvestigate> --objective "<the doubt>", then give the verdict again.\n'],
  ];
  assert.deepStrictEqual(rows.map(([[task, record, verdict, note]]) => {
    const r = fmap(dir, 'task', 'verdict', task, record, verdict, '--note', note);
    return [r.code, r.out];
  }), rows.map(([, why]) => [1, why]));
});

test('a trace task waits for a verdict on its feature and on each rule and workflow saved since it was claimed, or for why nobody read them', () => {
  const { dir } = repo();
  const id = tracing(dir);
  finishTrace(dir);
  edit(dir, '.feature-map/rules/rule.supplier.active.json', () => {});
  const run = (...args) => { const r = fmap(dir, 'task', ...args); return [r.code, r.out]; };
  const waits = () => ((run('done', id)[1].match(/wait for a second reader: ([^\n]*)\.\n|waits for a second reader: ([^\n]*)\.\n/) || []).slice(1).find(Boolean) || '').split(', ');
  const verdict = (...args) => run('verdict', id, ...args);
  assert.deepStrictEqual(waits(), ['feat.order.submit', 'rule.supplier.active']);
  run('add', '--target', 'feat.order.submit', '--work', 'verify', '--objective', 'Order with a blank status');
  assert.deepStrictEqual(verdict('rule.supplier.active', 'doubtful', '--note', 'The status may be blank.'), [0, `Recorded doubtful on rule.supplier.active in ${id}.\n`]);
  assert.deepStrictEqual(waits(), ['feat.order.submit']);
  verdict('rule.supplier.active', 'holds', '--note', 'A blank status is refused, rules.js:5.');
  const held = () => read(dir, `.feature-map/exploration/tasks/${id}.json`);
  assert.deepStrictEqual(held().verdicts.map(({ read_at: at, words, ...v }) => [v, /^\d{4}-/.test(at), /^[0-9a-f]{40}$/.test(words)]), [[{ record: 'rule.supplier.active', verdict: 'holds', note: 'A blank status is refused, rules.js:5.' }, true, true]]);
  const RULE = '.feature-map/rules/rule.supplier.active.json';
  edit(dir, RULE, (d) => {
    d.knowledge.limitations = ['Read once.'];
    d.not_seen_working = [];
  });
  assert.match(run('done', id)[1], /\n1 record waits for a second reader: feat\.order\.submit\.\nHave an agent/, 'what the map knows of the record is not its words');
  edit(dir, RULE, (d) => void (d.statement = `${d.statement} Always.`));
  assert.match(run('done', id)[1], /\n1 record changed after its verdict, so that verdict no longer counts: rule\.supplier\.active\.\nHave an agent/);
  verdict('feat.order.submit', 'holds', '--note', 'An order of exactly 10 000 is submitted, order-service.js:11.');
  edit(dir, SUBMITTING, (f) => void (f.summary = 'A supplier sends an order.'));
  assert.match(run('done', id)[1], /\n2 records changed after their verdicts, so those verdicts no longer count: feat\.order\.submit, rule\.supplier\.active\.\nHave an agent/);
  verdict('rule.supplier.active', 'corrected', '--note', 'A blank status is refused, rules.js:5.');
  assert.match(run('done', id)[1], /\n1 record changed after its verdict, so that verdict no longer counts: feat\.order\.submit\.\nHave an agent/);
  run('set', id, '--state', 'queued');
  assert.ok(!('verdicts' in held()), 'a released task starts again');
  run('next');
  edit(dir, SUBMIT, () => {});
  assert.deepStrictEqual(run('done', id, '--no-second-reader'), [1, '--no-second-reader says why nobody else read the records.\n']);
  assert.ok(!('no_second_reader' in held()));
  assert.match(run('done', id, '--no-second-reader', 'Subagents are off.')[1], new RegExp(`^${id} is complete`));
  assert.strictEqual(held().no_second_reader, 'Subagents are off.');
});

test('finishing other work warns of each feature whose evidence it saved and left with paths that nothing accounts for', () => {
  const { dir } = repo();
  edit(dir, SUBMIT, (e) => void e.paths.pop());
  fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture');
  const finish = (target, work) => {
    fmap(dir, 'task', 'add', '--target', target, '--work', 'discover', '--objective', `Read ${target}`, '--importance', '5');
    const id = fmap(dir, 'task', 'next').out.match(/task\.[a-z0-9-]+/)[0];
    work();
    const r = fmap(dir, 'task', 'done', id, '--done', 'Read it');
    return [r.code, r.out.split('\n').filter((l) => l.includes('not accounted for'))];
  };
  assert.deepStrictEqual(finish('src/shared', () => {}), [0, []], 'the evidence is from before the claim');
  assert.deepStrictEqual(finish('src/orders', () => edit(dir, SUBMIT, () => {})), [0, ['WARNING 1 of 3 paths in the code cited for feat.order.submit are not accounted for. Run fmap paths feat.order.submit.']]);
});

const discover = (dir, ...ids) => ids.forEach((id) => edit(dir, `${F}${id}.json`, (f) => void (f.knowledge.assessment = 'discovered')));
const traces = (dir) => explorationTasks(dir).filter((t) => t.work === 'trace').map((t) => [t.target, t.objective, t.scope, t.origin, t.state]).sort();
const TRACES = (origin) => [
  ['feat.supplier.register', 'Trace Register Supplier: its steps, rules, refusals, and endings', 'domain.supplier-management', origin, 'queued'],
  ['feat.supplier.suspend', 'Trace Suspend Supplier: its steps, rules, refusals, and endings', 'domain.supplier-management', origin, 'queued'],
];

test('a feature that is discovered, or that nothing describes, draws a warning and holds every exploration task open, until one command queues its trace', () => {
  const dir = copy();
  fmap(dir, 'explore', 'start', '--runtime', 'none: test fixture');
  fmap(dir, 'task', 'add', '--target', 'src/shared', '--work', 'discover', '--objective', 'Read the shared code', '--importance', '5');
  const id = fmap(dir, 'task', 'next').out.match(/task\.[a-z0-9-]+/)[0];
  discover(dir, 'feat.supplier.suspend');
  edit(dir, `${E}ev.supplier-service.lifecycle.json`, (e) => void e.claims.shift());
  edit(dir, `${F}feat.supplier.register.json`, (f) => void (f.knowledge.assessment = 'inferred'));
  fmap(dir, 'task', 'add', '--target', 'feat.supplier.register', '--work', 'reinvestigate', '--objective', 'Read it again');
  const warned = () => fmap(dir, 'validate').out.split('\n').filter((l) => l.includes(': trace: '));
  assert.deepStrictEqual(warned(), [['register', 'has no workflow, no rule, and no evidence'], ['suspend', 'is discovered and nothing more']].map(([f, why]) => `WARNING ${F}feat.supplier.${f}.json: trace: the feature ${why}, so its manual page is empty, and no open task traces it. Run fmap task add --untraced, which queues a trace task for each such feature.`));
  const nothing = fmap(dir, 'task', 'add', '--target', 'feat.supplier.suspend', '--work', 'fill', '--objective', 'Fill it');
  assert.match(nothing.out, /^Nothing added\. feat\.supplier\.suspend has no gaps/);
  const done = () => { const r = fmap(dir, 'task', 'done', id, '--done', 'Read it'); return [r.code, r.out.split('\n').filter((l) => !l.startsWith('WARNING')).join('\n')]; };
  assert.deepStrictEqual(done(), [1, 'These features have an empty manual page, and no open task traces them: feat.supplier.register, feat.supplier.suspend. Run fmap task add --untraced, then complete the task again.\n']);
  const untraced = () => { const r = fmap(dir, 'task', 'add', '--untraced'); return [r.code, r.out]; };
  assert.deepStrictEqual(untraced(), [0, 'Queued 2 trace tasks, one for each feature with an empty manual page that had none.\n']);
  assert.deepStrictEqual(traces(dir), TRACES('exploration'));
  assert.deepStrictEqual(untraced(), [0, 'Queued 0 trace tasks, one for each feature with an empty manual page that had none.\n']);
  assert.deepStrictEqual(warned(), []);
  assert.strictEqual(done()[0], 0);
});

test('a trace task is not done while its own feature is still marked discovered', () => {
  const { dir } = repo();
  const id = tracing(dir);
  finishTrace(dir);
  discover(dir, 'feat.order.submit');
  const r = fmap(dir, 'task', 'done', id, '--done', 'Traced it', '--no-second-reader', 'A test');
  assert.deepStrictEqual([r.code, r.out], [1, `${id} traces feat.order.submit, and is not finished.\n\nThe feature is still marked discovered.\nRun fmap set feat.order.submit knowledge.assessment <assessment>, with what its evidence supports.\n`]);
});

test('migrate queues a trace task, and no fill task, for each discovered feature', () => {
  const dir = copy();
  discover(dir, 'feat.supplier.register', 'feat.supplier.suspend');
  const queued = () => {
    const r = fmap(dir, 'migrate');
    assert.strictEqual(r.code, 0, r.out);
    return [r.out, explorationTasks(dir).filter((t) => t.origin === 'migration').map((t) => [t.work, t.target]).sort()];
  };
  const [first, tasks] = queued();
  assert.match(first, /^Queued a trace task for 2 features whose manual pages are empty\.$/m);
  assert.doesNotMatch(first, /fill tasks/);
  assert.deepStrictEqual(tasks, [['trace', 'feat.supplier.register'], ['trace', 'feat.supplier.suspend'], ['verify', 'rule.order.approval-threshold']]);
  assert.deepStrictEqual(traces(dir), TRACES('migration'));
  const [second, still] = queued();
  assert.doesNotMatch(second, /Queued/);
  assert.deepStrictEqual(still, tasks, 'a second migrate queues nothing');
});

test('reaffirm carries each entry of paths to where its line moved, and leaves out and names an entry whose statement the change touched', () => {
  const { dir, commit } = repo();
  const multiline = source(
    "'use strict';",
    'const APPROVAL_THRESHOLD = 10000;',
    'function submitOrder(supplier, order) {',
    '  if (!supplier) return null;',
    '  if (order.closed ||',
    '    order.late) return null;',
    '  if (!order.lines) return null;',
    '  return order.total > 5 ? 1 : 2;',
    '}',
    'module.exports = { submitOrder, APPROVAL_THRESHOLD };',
  );
  const file = path.join(dir, SERVICE);
  fs.writeFileSync(file, multiline);
  const at = commit('a longer service');
  const threshold = 'rule.order.approval-threshold';
  const means = 'A large order waits.';
  edit(dir, SUBMIT, (e) => {
    e.commit = at;
    e.sources = [{ path: SERVICE, symbol: 'APPROVAL_THRESHOLD', lines: '2' }, { path: SERVICE, symbol: 'submitOrder', lines: '3-9' }];
    e.paths = [entry(4, { record: 'flow.order.submit', means: 'It is refused.' }), entry(5, { technical: 'a' }), entry(7, { task: 'task.gone' }), entry(8, { record: threshold, means })];
  });
  commit('map');
  fs.mkdirSync(path.join(dir, 'src/sales'));
  fs.renameSync(file, path.join(dir, 'src/sales/order-service.js'));
  fs.writeFileSync(path.join(dir, 'src/sales/order-service.js'), multiline.replace("'use strict';", "'use strict';\n// Sales.").replace('order.late', 'order.early').replace('if (!supplier) return null;', 'if (!supplier) return null; // none'));
  const head = commit('move and change the service').slice(0, 7);
  const moved = { path: 'src/sales/order-service.js' };
  const r = fmap(dir, 'reaffirm', 'ev.order-service.submit');
  const next = read(dir, `${E}ev.order-service.submit.at-${head}.json`);
  assert.deepStrictEqual(next.paths, [{ ...moved, line: 8, task: 'task.gone' }, { ...moved, line: 9, record: threshold, means }]);
  const left = (line, by) => `NOTE line ${line} of ${SERVICE} changed, or no source cites it now, so its entry in paths, ${by}, is left out. Read the line again, and run fmap paths ev.order-service.submit.at-${head} to see each line with no entry.`;
  assert.deepStrictEqual(r.out.split('\n').filter((l) => /entry in paths/.test(l)), [left(4, 'flow.order.submit'), left(5, 'technical')]);
  assert.deepStrictEqual(errorsOn(dir, `ev.order-service.submit.at-${head}`), []);
  commit('map');
  fs.appendFileSync(path.join(dir, 'src/sales/order-service.js'), '\n');
  const last = commit('a blank line').slice(0, 7);
  fmap(dir, 'reaffirm', `ev.order-service.submit.at-${head}`, '--drop', threshold);
  assert.deepStrictEqual(read(dir, `${E}ev.order-service.submit.at-${last}.json`).paths, [{ ...moved, line: 8, task: 'task.gone' }], '--drop takes out the entries of the records it names');
});

test('lines cited outside any procedure say how many more decisions the file holds there, and the trace is not done until an exploration task targets that file', () => {
  const { dir, commit } = repo();
  fs.writeFileSync(path.join(dir, 'src/page.asp'), source('<%', 'If a Then b', 'If c Then d', 'If e Then f', 'Sub g()', '  If h Then i', 'End Sub', '%>'));
  commit('a page');
  const more = (said) => `src/page.asp: ${said} outside the cited lines and outside any procedure.`;
  const cite = (lines) => cites(dir, 'ev.page.read', [{ path: 'src/page.asp', lines }], { claims: [{ record: 'feat.order.submit', claim: 'It shows the page.' }], paths: [{ path: 'src/page.asp', line: 2, technical: 'a' }] });
  const rows = [['2', [more('2 more decisions sit')]], ['2-3', [more('1 more decision sits')]], ['2-4', []], ['5-7', []]];
  assert.deepStrictEqual(rows.map(([lines]) => {
    cite(lines);
    return [lines, fmap(dir, 'paths', 'ev.page.read').out.split(' paths accounted for\n')[1].split('\n').filter(Boolean)];
  }), rows);
  const id = tracing(dir);
  finishTrace(dir);
  cite('2');
  assert.deepStrictEqual(Object.keys(JSON.parse(fmap(dir, 'paths', 'feat.order.submit', '--json').stdout)), []);
  assert.match(fmap(dir, 'coverage').out, new RegExp(`^- Submit Purchase Order \\(\`feat.order.submit\`\\): ${more('2 more decisions sit')}$`, 'm'));
  const done = () => fmap(dir, 'task', 'done', id, '--done', 'Traced it', '--no-second-reader', 'A test').out;
  const queue = (target) => assert.strictEqual(fmap(dir, 'task', 'add', '--target', target, '--work', 'discover', '--objective', 'Read the rest').code, 0);
  queue('src/page.asp#g');
  assert.deepStrictEqual(done().trim().split('\n'), [
    `${id} traces feat.order.submit, and is not finished.`,
    '',
    '1 cited file holds more decisions than the evidence reaches, and no task targets it:',
    `- ${more('2 more decisions sit')}`,
    "Cite each part that this feature passes through. For the rest, run fmap task add --target <the file's path> --work discover --objective \"<what is left to read>\", and name what is left out in the limitations of feat.order.submit.",
  ]);
  queue('src/page.asp');
  const finished = done();
  assert.match(finished, new RegExp(`${id} is complete`));
  assert.deepStrictEqual(finished.split('\n').filter((l) => l.includes('page.asp: ')), [`WARNING ${more('2 more decisions sit')}`]);
});

test('code in a language the scanner reads in part says so, in fmap paths, when the trace is done, and in the coverage report, and a rule may rest on it', () => {
  const { dir, commit } = repo();
  fs.writeFileSync(path.join(dir, 'src/pay.swift'), source('func pay(o: Order) throws {', '  guard o.total <= 100 else { throw Big }', '}'));
  fs.writeFileSync(path.join(dir, 'src/pay.py'), source('def pay(o):', '    return o.total'));
  const at = commit('two payments');
  const id = tracing(dir);
  finishTrace(dir);
  const pay = (ending) => {
    edit(dir, SUBMIT, (e) => {
      e.commit = at;
      e.sources = [...e.sources.filter((s) => s.symbol !== 'pay'), { path: `src/pay.${ending}`, symbol: 'pay', lines: '1-2' }];
      e.claims[2].rests_on = ['pay'];
      e.paths = [...accounted.slice(0, 2), entry(11, { technical: 'a' })];
    });
    return fmap(dir, 'paths', 'feat.order.submit').out.split(' paths accounted for\n')[1].trim();
  };
  const done = () => fmap(dir, 'task', 'done', id, '--done', 'Traced it', '--no-second-reader', 'A test').out;
  const partly = 'src/pay.swift: fmap finds only some of the decisions in this kind of code, and only in the lines you cite. Read each whole procedure yourself, cite all of it, and record what each decision does.';
  const section = () => fmap(dir, 'coverage').out.split('## Paths not accounted for\n\n')[1].split('\n\n## ')[0];
  assert.strictEqual(pay('py'), '');
  assert.doesNotMatch(section(), /only some of the decisions/);
  assert.match(done(), /1 rule cites no line that decides anything/);
  assert.strictEqual(pay('swift'), partly);
  assert.match(section(), /^- Files ending in \.swift: fmap finds only some of their decisions, so paths can be missing from this list\.$/m);
  const out = done();
  assert.match(out, new RegExp(`${id} is complete`));
  assert.deepStrictEqual(out.split('\n').filter((l) => l.includes('pay.swift')), [`WARNING ${partly}`]);
});

test('the coverage report counts the lines of each described feature that nothing accounts for, and names each repository it could not read', () => {
  const dir = path.join(tmp(), 'app');
  fs.cpSync(repo().dir, dir, { recursive: true });
  const section = () => fmap(dir, 'coverage').out.split('## Paths not accounted for\n\n')[1].split('\n\n## ')[0].trim().split('\n');
  edit(dir, SUBMIT, (e) => void e.paths.pop());
  const other = 'https://example.com/other.git';
  for (const id of ['ev.save.read', 'ev.save.too']) cites(dir, id, [{ path: 'src/save.js' }], { repository: other, commit: PLACEHOLDER });
  const submitting = '- Submit Purchase Order (`feat.order.submit`): 1 of 3 paths in the cited code are not accounted for.';
  const unread = `- Not checked: No folder beside the source repository is a checkout of ${other}.`;
  const all = section();
  assert.deepStrictEqual([all.includes(submitting), all.at(-1), all.filter((l) => l.includes(other)).length], [true, unread, 1], all.join('\n'));
  discover(dir, 'feat.order.submit');
  assert.ok(!section().some((l) => l.includes('feat.order.submit')), 'a discovered feature waits for its trace');
  const order = [...fmap(dir, 'coverage').out.matchAll(/^## (.*)$/gm)].map((m) => m[1]);
  assert.strictEqual(order[order.indexOf('Verification gaps') + 1], 'Paths not accounted for');
  fs.rmSync(path.join(dir, '.git'), { recursive: true });
  assert.deepStrictEqual(section(), ['_Not checked: no Git repository._']);
});

test('the example map accounts for every path of the order submission, and says what calls its api entry point', () => {
  const { dir } = repo();
  const r = fmap(dir, 'paths', 'feat.order.submit');
  assert.deepStrictEqual([r.code, r.out.trim().split('\n').pop()], [0, '3 of 3 paths accounted for']);
  const id = tracing(dir);
  assert.deepStrictEqual(fmap(dir, 'task', 'done', id, '--no-second-reader', 'A test').out.split('\n').filter(Boolean).map((l) => l.split(' at ')[0]), [
    `${id} traces feat.order.submit, and is not finished.`,
    'No evidence on this feature was saved since the task was claimed',
    'Records written before that do not count as the work of this task. Read the code again, correct the records, and write the evidence.',
  ]);
  assert.deepStrictEqual(fmap(dir, 'validate').out.split('\n').filter((l) => /^(ERROR|WARNING)/.test(l)), []);
});

test('neither copy of the manual shows what accounts for a path, what calls an entry point, or what a second reader found', () => {
  const dir = copy();
  const kept = 'KEPT-FROM-READERS';
  edit(dir, SUBMIT, (e) => void (e.paths = [entry(7, { record: 'flow.order.submit', means: kept }), entry(8, { technical: kept })]));
  edit(dir, SUBMITTING, (f) => void (f.entry_points[1].called_by = kept));
  edit(dir, '.feature-map/exploration/tasks/task.f0f23454.json', (t) => Object.assign(t, { no_second_reader: kept, verdicts: [{ record: 'feat.order.submit', verdict: 'holds', note: kept, read_at: '2026-10-14T09:00:00Z' }] }));
  for (const copyFor of [[], ['--developer']]) {
    const out = path.join(dir, 'built');
    const r = fmap(dir, 'manual', '--out', out, ...copyFor);
    assert.strictEqual(r.code, 0, r.out);
    const pages = fs.readdirSync(dir, { recursive: true }).filter((f) => /^built/.test(f) && /\.(html|js)$/.test(f));
    assert.ok(pages.length > 10, r.out);
    assert.deepStrictEqual(pages.filter((f) => fs.readFileSync(path.join(dir, f), 'utf8').includes(kept)), []);
  }
});
