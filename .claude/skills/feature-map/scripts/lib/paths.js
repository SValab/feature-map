'use strict';
// ponytail: reads text, not a syntax tree, so a decision in a form LANGUAGES does not list goes unseen, and so does a function with no name that is not passed to a call, such as one returned or held in an array. Add a parser when those matter.

const fs = require('fs');
const path = require('path');
const { plural } = require('./prose');
const { arr, of, git, readBlobs, remoteUrl, restsOn, live, dataOf, kindOf } = require('./store');
const { edges, liveEvidence } = require('./graph');

const NO_CODE = /\.(?:md|markdown|txt|rst|json|jsonl|ya?ml|toml|css|scss|less|csv|tsv|xml|svg|config|resx)$/i;
const SEPARATOR = '\0';
const blank = (s) => s.replace(/[^\r\n]/g, ' ');
const quoted = (s) => {
  const eol = s.search(/[\r\n]/);
  return eol < 0 ? '"'.repeat(s.length) : '"'.repeat(eol) + blank(s.slice(eol));
};

const C_NOTES = String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`;
const LINE_STRINGS = String.raw`"(?:\\.|[^"\\\n])*"?|(?<!\w)'(?:\\.|[^'\\\n])*'?`;
const REGEX_LITERAL = String.raw`(?<=(?:^|[(,=:[!&|?{;+]|=>|\b(?:return|typeof|case))\s*)\/(?![*\/ ])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^\/\\\n[])+\/[a-z]*`;
const hides = (notes, strings, flags = 'g') => new RegExp(`(?<note>${notes})|${strings}`, flags);

const BRANCH = String.raw`(?:if|else\s*if|catch)\b(?!\s*[:=,.])|case\b(?!\s*[:=,.])`;
const heads = (pattern, flags = 'i') => new RegExp(`^(?:${pattern})`, flags);

const LANGUAGES = {
  vb: {
    files: /\.(?:bas|cls|frm|ctl|vbs?|asp|asa|aspx|ascx|asax|master)$/i,
    hide: hides(String.raw`'[^\n]*|(?<=(?:^|:)[ \t]*)rem\b[^\n]*`, String.raw`"(?:[^"\r\n]|"")*"?`, 'gim'),
    heads: heads(String.raw`(?:if|else\s*if|case|catch)\b|on\s+error\s+(?:resume\s+next|goto\s+(?!0\b|-1\b)\w+)`),
  },
  js: {
    files: /\.(?:[cm]?[jt]sx?|vue|svelte|html?)$/i,
    hide: new RegExp(`(?<note>${C_NOTES}|<!--[^\\n]*)|${LINE_STRINGS}|${REGEX_LITERAL}|[\`{}]`, 'gm'),
    heads: heads(BRANCH, ''),
    blocks: true,
  },
  c: {
    files: /\.(?:cs|java)$/i,
    hide: hides(String.raw`${C_NOTES}|^[ \t]*#[^\n]*`, String.raw`"""[\s\S]*?(?:"""|$)|\$?@\$?"(?:[^"]|"")*"?|${LINE_STRINGS}`, 'gm'),
    heads: heads(BRANCH, ''),
    blocks: true,
  },
  php: {
    files: /\.(?:php|phtml|inc)$/i,
    hide: hides(String.raw`${C_NOTES}|#(?!\[)[^\n]*`, String.raw`<<<['"]?(\w+)['"]?\r?\n[\s\S]*?\n[ \t]*\2\b|"(?:\\[\s\S]|[^"\\])*"?|'(?:\\[\s\S]|[^'\\])*'?`),
    heads: heads(BRANCH),
    blocks: true,
    words: true,
  },
  py: {
    files: /\.py$/i,
    hide: hides(String.raw`#[^\n]*`, String.raw`("""|''')[\s\S]*?(?:\2|$)|${LINE_STRINGS}`),
    heads: heads(String.raw`(?:if|elif|case)\b(?!\s*[:=,.)])|except\b`, ''),
    words: true,
  },
  rb: {
    files: /\.(?:rb|rake)$/i,
    hide: hides(String.raw`#[^\n]*`, String.raw`"(?:\\[\s\S]|[^"\\])*"?|(?<!\w)'(?:\\[\s\S]|[^'\\])*'?`),
    heads: heads(String.raw`(?:if|unless|elsif|when|rescue)\b`, ''),
    blocks: true,
    words: true,
  },
  sql: {
    files: /\.(?:sql|prc|pks|pkb)$/i,
    hide: hides(String.raw`--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`, String.raw`'(?:[^']|'')*'?`),
    heads: heads(String.raw`(?:if|else\s*if|elsif|(?:exception\s+)?when|begin\s+catch)\b`),
    words: true,
  },
  other: {
    files: /(?:)/,
    hide: hides(String.raw`(?:^|(?<=\s))(?:\/\/|#|--|'\s|<!--)[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|^[ \t]*(?:\*|rem\b)[^\n]*`, LINE_STRINGS, 'gim'),
    heads: heads(String.raw`${BRANCH}|(?:elsif|elif|unless|when|except|rescue)\b(?!\s*[:=,.])|on\s+error\s+(?:resume\s+next|goto\s+(?!0\b)\w+)`),
    blocks: true,
    words: true,
  },
};
const languageOf = (file) => Object.keys(LANGUAGES).find((k) => LANGUAGES[k].files.test(file));

function hideScript(text) {
  const token = new RegExp(LANGUAGES.js.hide);
  const holes = [];
  let out = '';
  let at = 0;
  const take = (to, how = (s) => s) => {
    out += how(text.slice(at, to));
    at = to;
  };
  const template = () => {
    const end = /(?:\\[\s\S]|\$(?!\{)|[^`\\$])*/y;
    end.lastIndex = at;
    end.exec(text);
    take(end.lastIndex, quoted);
    if (text[at] === '$') {
      take(at + 1, blank);
      take(at + 1);
      holes.push(0);
    } else take(at + 1, quoted);
  };
  for (;;) {
    token.lastIndex = at;
    const m = token.exec(text);
    if (!m) return out + text.slice(at);
    take(m.index);
    const [t] = m;
    if (t === '`') {
      take(at + 1, quoted);
      template();
    } else if (t === '}' && holes.at(-1) === 0) {
      holes.pop();
      take(at + 1);
      template();
    } else if (t === '{' || t === '}') {
      if (holes.length) holes[holes.length - 1] += t === '{' ? 1 : -1;
      take(at + 1);
    } else take(at + t.length, m.groups.note === undefined ? quoted : blank);
  }
}

const hide = (text, language) => (language === 'js' ? hideScript(text) : text.replace(LANGUAGES[language].hide, (m, ...rest) => (rest.at(-1).note === undefined ? quoted(m) : blank(m))));

function only(text, pieces, language) {
  const gap = (from, to) => (to > from ? `${SEPARATOR}${blank(text.slice(from + 1, to))}` : '');
  let out = '';
  let at = 0;
  for (const [from, to] of pieces) {
    out += `${gap(at, from)}${hide(text.slice(from, to), language)}`;
    at = to;
  }
  return out + gap(at, text.length);
}

const SERVER = { vb: /<%[=@]?(?<code>[\s\S]*?)(?:%>|$)/dg, php: /<\?(?:php\b|=)?(?<code>[\s\S]*?)(?:\?>|$)/dgi };
const SCRIPT = /<script\b[^>]*>(?<code>[\s\S]*?)(?:<\/script|$)/dgi;
const pieces = (text, pattern) => [...text.matchAll(pattern)].map((m) => m.indices.groups.code);

function layers(text, file) {
  if (NO_CODE.test(file)) return [];
  const language = languageOf(file);
  const server = SERVER[/\.(?:bas|cls|frm|ctl|vbs?)$/i.test(file) ? null : language];
  const script = (page) => ({ language: 'js', code: only(page, pieces(page, SCRIPT), 'js') });
  if (server) return [{ language, code: only(text, pieces(text, server), language) }, script(text.replace(server, (m) => blank(m)))];
  if (/\.(?:vue|svelte|html?)$/i.test(file)) return [script(text)];
  return [{ language, code: hide(text, language) }];
}

const CONTINUES = /[ \t]_\s*$|\\\s*$|(?:&&|\|\||\s\?)\s*$/;
const CONTINUED = /\s*(?:&&|\|\||[?:]\s|(?:and|or)\b)/iy;

const NEAR = 200;
const VALUE = /(?:[(,[:?]|&&|\|\||\s=|\b(?:return|is|not|with)|\bnew\s+[\w.<>,?[\]\s]*(?:\([^()]*\))?)\s*$/;
const TAG_TEXT = /(?:^|[^\s=-])>[^<>(){}[\]]*$/;
const opensValue = (before) => VALUE.test(before) && !TAG_TEXT.test(before);

function without(code, from, to, holes) {
  let out = '';
  let at = from;
  for (const [a, b] of holes) {
    out += code.slice(at, a) + blank(code.slice(a, b));
    at = b;
  }
  return out + code.slice(at, to);
}

function statements(code, language) {
  const { blocks } = LANGUAGES[language];
  const out = [];
  const open = [];
  let from = 0;
  let holes = [];
  let line = 0;
  const brace = () => open.findLast((o) => o.block || o.around) || {};
  const joined = () => open.length > 0 && !open.at(-1).block;
  const cut = (to, skip = 1) => {
    const start = from + code.slice(from, to).match(/^[\s,)\]\0]*/)[0].length;
    if (start < to) out.push({ from: start, to, text: without(code, start, to, holes), inside: brace().head });
    from = to + skip;
    holes = [];
  };
  const closeValue = (to) => {
    const { around } = open.pop();
    if (!around) return;
    cut(to);
    ({ from, holes } = around);
    holes.push([around.at, to]);
  };
  const end = (to) => {
    while (joined()) closeValue(to);
    cut(to);
  };
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === '(' || c === '[' || (c === '{' && !blocks)) open.push({});
    else if (c === '{' && joined() && language !== 'other' && opensValue(code.slice(Math.max(from, i - NEAR), i))) {
      open.push({ around: { from, holes, at: i + 1 } });
      from = i + 1;
      holes = [];
    } else if (c === '}' && brace().around) {
      while (open.at(-1) !== brace()) open.pop();
      closeValue(i);
    } else if (c === ',' && (open.at(-1) || {}).around) cut(i);
    else if (c === ')' || c === ']' || (c === '}' && !blocks)) {
      if (joined() && !open.at(-1).around) open.pop();
    } else if (c === '{') {
      const head = code.slice(from, i).trim();
      cut(i);
      open.push({ block: true, head });
    } else if (c === '}') {
      end(i);
      open.pop();
    } else if (c === SEPARATOR) end(i);
    else if (c === ';' || (c === ':' && language === 'vb' && code[i + 1] !== '=')) {
      if (!joined()) cut(i);
    } else if (c === '\n') {
      CONTINUED.lastIndex = i;
      const last = code.slice(Math.max(from, line), i);
      if (!joined() && (!last.trim() || (!CONTINUES.test(last) && !CONTINUED.test(code)))) cut(i);
      line = i + 1;
    }
  }
  do end(code.length); while (open.pop());
  return out.sort((a, b) => a.from - b.from);
}

function afterClosing(code, at) {
  const [up, down] = [code[at], { '(': ')', '[': ']', '{': '}' }[code[at]]];
  let depth = 0;
  for (let i = at; i < code.length; i++) {
    if (code[i] === up) depth++;
    else if (code[i] === down && --depth === 0) return i + 1;
  }
  return code.length;
}

function hasItsElse(code, at) {
  let depth = 0;
  for (let i = at + 1; i < code.length; i++) {
    if ('([{'.includes(code[i])) depth++;
    else if (')]}'.includes(code[i]) && --depth < 0) return false;
    else if (depth === 0 && code[i] === ':') return true;
    else if (depth === 0 && code[i] === ';') return false;
  }
  return false;
}

const LOOP = /^(?:for|foreach|while)\s*(?:await\s*)?(?=\()/;
const HEADERS = { vb: /^select\s+case\b/i };
const JSX = /&&\s*\(?\s*<[\w>]/;
const CASE = /\bcase\s+(?:\S+\s+)?when\b/i;
const IIF = /\biif\s*\(/gi;

function testsOf(code, { from, text: whole, inside }, language) {
  const { heads: head, blocks } = LANGUAGES[language];
  let text = whole;
  if ((HEADERS[language] || /^switch\b/).test(text)) return null;
  const loop = blocks && text.match(LOOP);
  if (loop) text = text.slice(afterClosing(text, loop[0].length)).trimStart();
  const marks = [...whole.matchAll(/\s\?\s/g)].filter((m) => hasItsElse(code, from + m.index + 1));
  const ternaries = marks.length + arr(text.match(IIF)).length;
  const beforeThen = text.split(/\bthen\b/i)[0];
  if (head.test(text) || (/^default\s*:/.test(text) && /^switch\b/.test(inside || ''))) {
    const bracket = text.search(/\(/);
    return { tests: blocks && /^(?:else\s*)?if\s*\(/i.test(text) ? text.slice(bracket, afterClosing(text, bracket)) : beforeThen, branches: 1 + ternaries };
  }
  if (CASE.test(text)) return { tests: beforeThen, branches: 1 + ternaries };
  if (ternaries) return { tests: marks.length ? whole.slice(0, marks[0].index) : beforeThen, branches: ternaries };
  const jsx = language === 'js' && text.match(JSX);
  return jsx ? { tests: text.slice(0, jsx.index), branches: 1 } : null;
}

const JOINS = /&&|\|\|/g;
const WORD_JOINS = /&&|\|\||\b(?:and|or|andalso|orelse)\b/gi;

const lineStarts = (text) => [0, ...[...text.matchAll(/\n/g)].map((m) => m.index + 1)];
function lineAt(starts, offset) {
  let [low, high] = [0, starts.length];
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (starts[mid] <= offset) low = mid;
    else high = mid;
  }
  return low + 1;
}

const said = (s) => s.replace(/[ \t]_[ \t]*\r?\n/g, ' ').replace(/\s+/g, ' ').trim();

function arrowEnd(code, at) {
  const start = at + code.slice(at).search(/\S|$/);
  if (code[start] === '{') return afterClosing(code, start);
  const carriesOn = /\s*[.?:&|+*/<=-]/y;
  let depth = 0;
  let line = start;
  for (let i = start; i < code.length; i++) {
    if ('([{'.includes(code[i])) depth++;
    else if (')]}'.includes(code[i])) {
      if (--depth < 0) return i;
    } else if (depth === 0 && (code[i] === ';' || code[i] === ',')) return i;
    else if (code[i] === '\n') {
      carriesOn.lastIndex = i;
      if (depth === 0 && !CONTINUES.test(code.slice(line, i)) && !/=>\s*$/.test(code.slice(line, i)) && !carriesOn.test(code)) return i;
      line = i + 1;
    }
  }
  return code.length;
}

function bodyEnd(code, at, { block, arrow }) {
  const follows = /\s*(?:\{|=>|:|throws\b|where\b)/y;
  follows.lastIndex = at;
  const [ahead] = follows.exec(code) || [];
  if (!ahead) return null;
  for (let i = at; i < code.length; i++) {
    const returnsFunction = code.startsWith('=>', i);
    if (returnsFunction && arrow) return arrowEnd(code, i + 2);
    if (returnsFunction && !ahead.endsWith(':')) return null;
    const typeLiteral = code[i] === '{' && /(?:[:<|&,]|=>)\s*$/.test(code.slice(at, i));
    if (returnsFunction) i++;
    else if (code[i] === '(' || typeLiteral) i = afterClosing(code, i) - 1;
    else if (code[i] === '{') return block ? afterClosing(code, i) : null;
    else if (';=})'.includes(code[i])) return null;
  }
  return null;
}

const METHOD = /^[ \t\0]*((?:[\w$<>[\],.?&*@|\\"]+[ \t]+)*?)\*?([\w$#]+)[ \t]*(?:<[^()\n]{0,200}>)?\(/gm;
const NOT_A_NAME = /^(?:if|for|foreach|while|switch|catch|function|using|lock|fixed|synchronized|with|return|await|async|typeof|new|super|this|elseif|when)$/;
const NOT_A_DECLARATION = /\b(?:return|new|await|throw|else|case|typeof|delete|yield|in|of)\b/;
const ASSIGNED = /^[ \t\0]*(?:(?:export|default|const|let|var|static|public|private|protected|readonly|override|declare)[ \t]+)*(?:[\w$]+\.)*([\w$#]+)[ \t]*(?::[^=\n]{0,300})?[=:]\s*(?:async\b[ \t]*)?(function\b|(?:<[^()\n]{0,200}>)?\(|[\w$]+[ \t]*=>)/gm;

const CALLEE = /(\.?[\w$]+)\s*(?:<[^()]*>)?$/;
const FUNCTION = /\s*(?:async\b\s*)?(?:(?<word>function\b[^(]*)?\(|[\w$]+\s*=>)/y;

function passedToCalls(code, language) {
  const found = [];
  const open = [];
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if ('([{'.includes(c)) open.push(c === '(' && (code.slice(Math.max(0, i - NEAR), i).match(CALLEE) || [])[1]);
    else if (')]}'.includes(c)) open.pop();
    const name = open.at(-1);
    if (!'(,'.includes(c) || !name || NOT_A_NAME.test(name)) continue;
    FUNCTION.lastIndex = i + 1;
    const m = FUNCTION.exec(code);
    if (!m || (language === 'php' && !m.groups.word)) continue;
    const at = m.index + m[0].length;
    const to = m[0].endsWith('=>') ? arrowEnd(code, at) : bodyEnd(code, afterClosing(code, at - 1), m.groups.word ? { block: true } : { arrow: true });
    if (to !== null) found.push({ name: name.replace('.', ''), from: m.index + m[0].search(/\S/), to, passed: true });
  }
  return found;
}

function inBraces(code, language) {
  const found = passedToCalls(code, language);
  const add = (name, from, to) => to !== null && found.push({ name, from, to });
  for (const m of code.matchAll(METHOD)) {
    const [whole, before, name] = m;
    if (NOT_A_NAME.test(name) || NOT_A_DECLARATION.test(before)) continue;
    add(name, m.index, bodyEnd(code, afterClosing(code, m.index + whole.length - 1), { block: true, arrow: language === 'c' && before !== '' }));
  }
  if (language === 'js') {
    for (const m of code.matchAll(ASSIGNED)) {
      const at = m.index + m[0].length;
      if (m[2].endsWith('=>')) add(m[1], m.index, arrowEnd(code, at));
      else if (m[2] === 'function') add(m[1], m.index, bodyEnd(code, afterClosing(code, code.indexOf('(', at)), { block: true }));
      else add(m[1], m.index, bodyEnd(code, afterClosing(code, at - 1), { arrow: true }));
    }
  }
  return found;
}

const VB_EDGE = /^[ \t\0]*(?:(?:(?:public|private|friend|protected|static|shared|async|iterator|overrides|overridable|overloads|notoverridable|shadows|default|readonly|writeonly|partial)[ \t]+)*(?:function|sub|property(?:[ \t]+(?:get|let|set))?)[ \t]+(?<name>\w+)|end[ \t]+(?:function|sub|property)\b)/gim;

function inVb(code) {
  const found = [];
  let open = null;
  for (const m of code.matchAll(VB_EDGE)) {
    if (m.groups.name) open = { name: m.groups.name, from: m.index + m[0].search(/[^ \t\0]/) };
    else if (open) {
      found.push({ ...open, to: m.index + m[0].length });
      open = null;
    }
  }
  return found;
}

function inPython(code) {
  return [...code.matchAll(/^([ \t]*)(?:async[ \t]+)?def[ \t]+(\w+)[^(\n]*\(/gm)].map((m) => {
    const body = afterClosing(code, m.index + m[0].length - 1);
    let to = body;
    for (const line of code.slice(body).matchAll(/\n([ \t]*)\S[^\n]*/g)) {
      if (line[1].length <= m[1].length) break;
      to = body + line.index + line[0].length;
    }
    return { name: m[2], from: m.index, to };
  });
}

function inSql(code) {
  const edges = [...code.matchAll(/^[ \t]*(?:(?:create(?:\s+or\s+(?:alter|replace))?|alter)\s+(?:proc(?:edure)?|function|trigger)\s+(?:[\w"[\]]+\.)*["[]?(?<name>\w+)|go[ \t\r]*$)/gim)];
  return edges.map((m, i) => ({ name: m.groups.name, from: m.index, to: code.slice(0, (edges[i + 1] || { index: code.length }).index).trimEnd().length })).filter((p) => p.name);
}

const PROCEDURES = { vb: inVb, js: inBraces, c: inBraces, php: inBraces, py: inPython, sql: inSql };

const readInPart = (file) => !NO_CODE.test(file) && !PROCEDURES[languageOf(file)];

const remembered = (read) => {
  const seen = new Map();
  return (text, file) => {
    if (!seen.has(text)) seen.set(text, {});
    return (seen.get(text)[file] ||= read(text, file));
  };
};

const scan = remembered((text, file) => {
  const starts = lineStarts(text);
  return layers(text, file).map(({ language, code }) => ({
    language,
    code,
    statements: statements(code, language).map((s) => ({ ...s, line: lineAt(starts, s.from), said: () => said(text.slice(s.from, s.to)) })),
    procedures: (PROCEDURES[language] || (() => []))(code, language).map((p) => ({ ...p, from: lineAt(starts, p.from), to: lineAt(starts, p.to - 1) })),
  }));
});

const decisions = remembered((text, file) => {
  const found = new Map();
  for (const { language, code, statements: list } of scan(text, file)) {
    for (const s of list) {
      const decided = testsOf(code, s, language);
      if (!decided) continue;
      const conditions = decided.branches + arr(decided.tests.match(language === 'js' || language === 'c' ? JOINS : WORD_JOINS)).length;
      const before = found.get(s.line);
      found.set(s.line, { line: s.line, text: before ? `${before.text} / ${s.said()}` : s.said(), conditions: conditions + (before ? before.conditions : 0) });
    }
  }
  return [...found.values()].sort((a, b) => a.line - b.line);
});

const procedures = (text, file) => scan(text, file).flatMap((part) => part.procedures).sort((a, b) => a.from - b.from || b.to - a.to);

const holds = (p, line) => line >= p.from && line <= p.to;
const FOLDED = ['vb', 'sql', 'php'];

function isCall(language, before, name, after, owners) {
  const owner = before.match(/([\w$]*)\s*(?:\.|->|::)\s*$/);
  if (owner && language !== 'sql' && !owners.has(owner[1].toLowerCase())) return false;
  if (language === 'vb') return !(/(?:^|\b(?:then|else)\b)\s*(?:set\s+|let\s+)?$/i.test(before) && /^\s*=/.test(after));
  if (/^\s*(?:<[^()]*>)?\s*\(/.test(after)) return true;
  if (language === 'sql') return /\b(?:exec(?:ute)?|call|perform)\s+(?:@\w+\s*=\s*)?[\w.[\]"]*$/i.test(before);
  return language === 'js' && /^[A-Z]/.test(name) && before.endsWith('<');
}

const calls = remembered((text, file) => {
  const decided = decisions(text, file);
  const found = new Map();
  for (const { language, code, statements: list, procedures: all } of scan(text, file)) {
    const declared = all.filter((p) => !p.passed);
    const fold = (s) => (FOLDED.includes(language) ? s.toLowerCase() : s);
    const deciding = new Map(declared.filter((p) => decided.some((d) => holds(p, d.line))).map((p) => [fold(p.name), p.name]));
    if (!deciding.size) continue;
    const owners = new Set(['this', '$this', 'self', 'me', 'static', 'base', ...[...code.matchAll(/\bclass\s+(\w+)/gi)].map((m) => m[1].toLowerCase())]);
    for (const s of list) {
      const statement = s.text;
      for (const m of statement.matchAll(/[\w$#]+/g)) {
        const call = deciding.get(fold(m[0]));
        if (!call || declared.some((p) => p.name === call && p.from === s.line)) continue;
        if (isCall(language, statement.slice(0, m.index), m[0], statement.slice(m.index + m[0].length), owners)) found.set(`${s.line} ${call}`, { line: s.line, text: s.said(), call });
      }
    }
  }
  return [...found.values()].sort((a, b) => a.line - b.line);
});

const pathAt = (text, file, line) => [...decisions(text, file), ...calls(text, file)].find((l) => l.line === line);

const opened = new WeakMap();

function foldersBeside(source) {
  const gitDir = git(source, 'rev-parse', '--git-common-dir');
  return [...new Set([source, ...(gitDir ? [path.dirname(path.resolve(source, gitDir))] : [])].map((dir) => path.dirname(dir)))];
}

function cited(map, evidence) {
  if (!opened.has(map)) opened.set(map, { homes: new Map(), texts: new Map(), held: new Map(), siblings: null });
  const memo = opened.get(map);
  const checkouts = (url) => {
    memo.siblings = memo.siblings || foldersBeside(map.source).flatMap((parent) => fs.readdirSync(parent).map((name) => path.join(parent, name)))
      .filter((dir) => fs.existsSync(path.join(dir, '.git'))).map((dir) => ({ dir, url: remoteUrl(dir) }));
    return memo.siblings.filter((s) => s.url === url).map((s) => s.dir);
  };
  const holdsObject = (dir, spec) => {
    const key = `${dir}\0${spec}`;
    if (!memo.held.has(key)) memo.held.set(key, git(dir, 'cat-file', '-e', spec) !== null);
    return memo.held.get(key);
  };
  const holdsCommit = (dir, commit) => holdsObject(dir, `${commit}^{commit}`);
  const find = (url, commit) => {
    if (!url) return { dir: map.source };
    const dirs = checkouts(url);
    if (!dirs.length) return { reason: `No folder beside the source repository is a checkout of ${url}.` };
    const dir = dirs.find((d) => holdsCommit(d, commit));
    return dir ? { dir } : { reason: `The checkout of ${url} beside the source repository does not hold commit ${commit.slice(0, 7)}.` };
  };
  const home = (e) => {
    const key = `${e.repository || ''} ${e.commit}`;
    if (!memo.homes.has(key)) memo.homes.set(key, find(e.repository, e.commit));
    return memo.homes.get(key);
  };
  const keyOf = (e, file) => `${home(e).dir}\0${e.commit}:${file}`;
  const wanted = new Map();
  for (const e of evidence.filter((x) => home(x).dir)) {
    for (const { path: file } of arr(e.sources)) if (!memo.texts.has(keyOf(e, file))) wanted.set(home(e).dir, (wanted.get(home(e).dir) || new Set()).add(`${e.commit}:${file}`));
  }
  for (const [dir, specs] of wanted) {
    const got = readBlobs(dir, [...specs]) || new Map();
    for (const spec of specs) memo.texts.set(`${dir}\0${spec}`, (got.get(spec) || '').includes('\0') ? undefined : got.get(spec));
  }
  const text = (e, file) => memo.texts.get(keyOf(e, file));
  const unread = (e, file) => {
    const { dir, reason } = home(e);
    if (reason || text(e, file) !== undefined) return reason;
    if (!holdsCommit(dir, e.commit)) return `Git finds no commit ${e.commit.slice(0, 7)} in the source repository.`;
    return holdsObject(dir, `${e.commit}:${file}`) ? undefined : `Commit ${e.commit.slice(0, 7)} holds no file ${file}.`;
  };
  return { unread, text };
}

const range = (lines) => {
  const [from, to = from] = lines.split('-').map(Number);
  return { from, to };
};

function outermost(list) {
  const out = [];
  for (const p of list) if (!out.length || p.from > out.at(-1).to) out.push(p);
  return out;
}

function scopeOf(source, declared) {
  const outer = outermost(declared);
  const touched = (r) => outer.filter((p) => p.from <= r.to && p.to >= r.from);
  if (source.lines) return [range(source.lines), ...touched(range(source.lines))];
  const named = declared.filter((p) => !p.passed && source.symbol && p.name.toLowerCase() === source.symbol.toLowerCase());
  return named.length ? named.flatMap(touched) : [{ from: 1, to: Infinity }];
}

const within = (scope, line) => scope.some((r) => holds(r, line));

function lapse(map, { task }) {
  if (!task) return null;
  if (!map.byId.has(task)) return `${task} does not exist`;
  if (!kindOf(map, task, 'exploration-task')) return `${task} is not a task`;
  return dataOf(map, task).state === 'complete' ? `${task} is complete` : null;
}

function decidingLine(read, e, claim) {
  for (const s of arr(e.sources).filter((x) => restsOn(claim, x))) {
    const text = read.text(e, s.path);
    const { from, to } = s.lines ? range(s.lines) : { from: 1, to: Infinity };
    const found = text !== undefined && decisions(text, s.path).find((d) => d.line >= from && d.line <= to);
    if (found) return { path: s.path, line: found.line };
  }
  return null;
}

const traces = (map) => liveEvidence(map).filter((e) => e.type === 'source_trace' && e.commit);

function survey(map, records) {
  const wanted = new Set(records);
  const evidence = traces(map).filter((e) => arr(e.claims).some((c) => wanted.has(c.record)));
  const read = cited(map, evidence);
  const skipped = evidence.flatMap((e) => [...new Set(arr(e.sources).map((s) => read.unread(e, s.path)).filter(Boolean))].map((reason) => ({ evidence: e.id, reason })));
  const files = new Map();
  for (const e of evidence) {
    for (const file of new Set(arr(e.sources).map((s) => s.path))) {
      const text = read.text(e, file);
      if (text === undefined) continue;
      const key = `${e.repository || ''}\0${file}\0${text}`;
      if (!files.has(key)) files.set(key, { repository: e.repository, path: file, commit: e.commit, text, scopes: [], entries: new Map() });
      const f = files.get(key);
      const declared = procedures(text, file);
      for (const s of e.sources.filter((x) => x.path === file)) {
        const resting = arr(e.claims).filter((c) => restsOn(c, s));
        const ranges = scopeOf(s, declared);
        if (!resting.length || resting.some((c) => !c.absence)) f.scopes.push({ evidence: e.id, ranges, loose: s.lines && ranges.length === 1 });
      }
      for (const entry of arr(e.paths).filter((p) => p.path === file)) {
        const lapsed = lapse(map, entry);
        if (!(f.entries.get(entry.line) || {}).entry) f.entries.set(entry.line, lapsed ? { lapsed } : { entry });
      }
    }
  }
  const paths = [...files.values()].flatMap(({ text, scopes, entries, ...file }) => {
    const all = scopes.flatMap((s) => s.ranges);
    const declared = procedures(text, file.path);
    const outer = outermost(declared);
    const lines = new Map(decisions(text, file.path).map((d) => [d.line, d]));
    for (const c of calls(text, file.path)) if (!declared.some((p) => !p.passed && p.name === c.call && within(all, p.from))) lines.set(c.line, { ...c, ...lines.get(c.line) });
    return [...lines.values()].filter((l) => within(all, l.line)).sort((a, b) => a.line - b.line).map((l) => ({
      ...file,
      ...l,
      evidence: [...new Set(scopes.filter((s) => within(s.ranges, l.line)).map((s) => s.evidence))],
      procedure: outer.find((p) => holds(p, l.line)),
      ...entries.get(l.line),
    }));
  });
  const outside = [...files.values()].map(({ path: file, text, scopes }) => {
    const reached = [...scopes.flatMap((s) => s.ranges), ...procedures(text, file)];
    return { path: file, count: decisions(text, file).filter((d) => !within(reached, d.line)).length, evidence: scopes.filter((s) => s.loose).map((s) => s.evidence) };
  }).filter((o) => o.count && o.evidence.length);
  const partly = [...files.values()].filter((f) => f.scopes.length && readInPart(f.path)).map((f) => ({ path: f.path, evidence: f.scopes.map((s) => s.evidence) }));
  return { paths, skipped, outside, partly };
}

const unchecked = (s) => `${s.evidence}: its paths were not checked. ${s.reason}`;
const leftOut = (o) => `${o.path}: ${plural(o.count, 'more decision')} ${o.count === 1 ? 'sits' : 'sit'} outside the cited lines and outside any procedure.`;
const inPart = (files) => (files.length ? [`${[...new Set(files.map((f) => f.path))].join(', ')}: fmap finds only some of the decisions in this kind of code, and only in the lines you cite. Read each whole procedure yourself, cite all of it, and record what each decision does.`] : []);

function recordsOf(map, feature) {
  const d = dataOf(map, feature);
  const flows = arr(d.workflows);
  const reached = edges(map).filter((e) => flows.includes(e.from) && ['governed_by', 'produces'].includes(e.type)).map((e) => e.to);
  return [...new Set([feature, ...flows, ...arr(d.rules), ...reached])].filter((id) => dataOf(map, id) && live(dataOf(map, id)));
}

function surveyFeatures(map) {
  cited(map, traces(map));
  return of(map, 'feature').filter((f) => live(f) && (f.knowledge || {}).assessment !== 'discovered').map((f) => ({ feature: f.id, ...survey(map, recordsOf(map, f.id)) }));
}

module.exports = { decisions, procedures, calls, pathAt, cited, range, decidingLine, traces, survey, surveyFeatures, recordsOf, readInPart, unchecked, leftOut, inPart };
