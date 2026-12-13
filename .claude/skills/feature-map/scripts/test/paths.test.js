'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { decisions, calls, procedures } = require('../lib/paths');
const { read, edit, fmap, copy, repo, E } = require('../testing/harness');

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
    ), [[2, 2], [4, 1], [6, 2], [7, 1], [10, 1]]],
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
    ), [[1, 2], [2, 1], [3, 1], [5, 1], [6, 1], [8, 1], [9, 1], [11, 1]]],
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
    ['C#', 'a.cs', source(
      '#if DEBUG',
      'string p = @"C:\\"; char q = \'"\';',
      'if (a || b) c();',
      'catch (IOException e) when (d) {',
      'var f = g ? 1 : 2;',
    ), [[3, 2], [4, 1], [5, 1]]],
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
    ['SQL', 'a.sql', source('CREATE PROC outer_one AS', 'EXEC dbo.inner_one 1', 'GO', 'CREATE PROC inner_one AS', 'IF 1 = 1 PRINT 1'), [[2, 'inner_one']]],
  ];
  assert.deepStrictEqual(
    rows.map(([name, path, text]) => [name, calls(text, path).map((c) => [c.line, c.call])]),
    rows.map(([name, , , expected]) => [name, expected]),
  );
});

const SUBMIT = E + 'ev.order-service.submit.json';
const SERVICE = 'src/orders/order-service.js';
const entry = (line, rest) => ({ path: SERVICE, line, ...rest });
const errorsOn = (dir, id) => fmap(dir, 'validate').out.split('\n').filter((l) => l.startsWith('ERROR') && l.includes(`/${id}.json: `)).map((l) => l.slice(l.indexOf('.json: ') + 7));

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
  const { dir, commit } = repo();
  edit(dir, SUBMIT, (e) => void (e.paths = [entry(7, { technical: 'a' }), entry(9, { technical: 'b' })]));
  fs.writeFileSync(path.join(dir, SERVICE), '');
  const head = commit('the code went away');
  const { commit: base } = read(dir, SUBMIT);
  assert.notStrictEqual(base, head);
  assert.deepStrictEqual(errorsOn(dir, 'ev.order-service.submit'), [`paths[1].line: line 9 of ${SERVICE} at ${base.slice(0, 7)} starts no decision and no call that fmap finds. Run "fmap paths ev.order-service.submit" to list the lines that do.`]);
});
