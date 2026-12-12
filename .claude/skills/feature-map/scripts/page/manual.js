(function () {
  'use strict';
  var root = document.currentScript.getAttribute('src').replace(/[^/]*$/, '');
  var KINDS = { a: 'Area', t: 'Task', m: 'Message', r: 'Rule' };
  var GROUPS = [['a', 'Areas'], ['t', 'Tasks'], ['m', 'Messages'], ['r', 'Rules']];
  var QUICK = 8;
  var GROUP = 25;
  var ANY_WORDS = '\\S+(?: \\S+)*?';
  var PART = /\{[^}]*\}/g;
  var rows = null;
  var waiting = [];

  function words(s) {
    return ' ' + String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
  }
  function typing(el) {
    return el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  }

  function pasted(message) {
    var parts = [];
    message.split(PART).forEach(function (part, i) {
      if (i) parts.push(ANY_WORDS);
      if (words(part).trim()) parts.push(words(part).trim());
    });
    return new RegExp(' ' + parts.join(' ') + ' ', 'u');
  }

  function loadIndex(done) {
    if (rows) return done();
    waiting.push(done);
    if (waiting.length > 1) return;
    var s = document.createElement('script');
    s.src = root + 'search-index.js';
    s.onload = function () {
      rows = window.MANUAL_INDEX.map(function (r) {
        var row = { title: r[0], kind: r[1], area: r[2], link: r[3] };
        row.titleWords = words(row.title);
        row.allWords = words(row.title + ' ' + row.area + ' ' + r[4]);
        row.message = row.kind === 'm' && row.title.indexOf('{') >= 0 ? pasted(row.title) : null;
        return row;
      });
      waiting.splice(0).forEach(function (f) { f(); });
    };
    document.head.appendChild(s);
  }

  function score(row, query, tokens) {
    if (row.message && row.message.test(query)) return 100;
    var total = 0;
    for (var i = 0; i < tokens.length; i++) {
      var t = ' ' + tokens[i];
      if (row.titleWords.indexOf(t + ' ') >= 0) total += 12;
      else if (row.titleWords.indexOf(t) >= 0) total += 8;
      else if (row.allWords.indexOf(t) >= 0) total += 2;
      else return 0;
    }
    if (tokens.length > 1 && row.titleWords.indexOf(query) >= 0) total += 20;
    return total + ({ t: 3, a: 4 }[row.kind] || 0);
  }

  // shortcut: a plain scan of every row per keystroke, about 6 ms at 4,000 rows; build a word index past ~20,000 rows.
  function search(q) {
    var query = words(q);
    var tokens = query.trim().split(' ').filter(Boolean);
    if (!tokens.length) return [];
    return rows
      .map(function (row) { return { row: row, score: score(row, query, tokens) }; })
      .filter(function (s) { return s.score > 0; })
      .sort(function (a, b) { return b.score - a.score || a.row.title.length - b.row.title.length; })
      .map(function (s) { return s.row; });
  }

  function hit(row) {
    return '<a class="hit" href="' + esc(root + row.link) + '"><span class="kind">' + KINDS[row.kind] + '</span> ' + (row.message ? esc(row.title).replace(PART, function (part) { return '<var>' + part.slice(1, -1) + '</var>'; }) : esc(row.title)) + (row.area ? ' <span class="area">· ' + esc(row.area) + '</span>' : '') + '</a>';
  }
  function nothing(q) {
    return '<p class="none">Nothing matches “' + esc(q) + '”. Try fewer or shorter words.</p>';
  }

  function quickFind(box) {
    var form = box.closest('form');
    var input = form.querySelector('input');
    var chosen = -1;
    function show() {
      var q = input.value;
      loadIndex(function () {
        if (input.value !== q) return;
        var found = search(q);
        chosen = -1;
        box.innerHTML = found.length ? found.slice(0, QUICK).map(hit).join('') + (found.length > QUICK ? '<p class="more">' + found.length + ' matches. Press Enter to see them all.</p>' : '') : nothing(q);
        box.hidden = !q.trim();
      });
    }
    input.addEventListener('input', show);
    input.addEventListener('focus', function () { loadIndex(function () {}); });
    input.addEventListener('keydown', function (e) {
      var links = box.querySelectorAll('a');
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        chosen = Math.max(0, Math.min(links.length - 1, chosen + (e.key === 'ArrowDown' ? 1 : -1)));
        links.forEach(function (a, i) { a.classList.toggle('chosen', i === chosen); });
      } else if (e.key === 'Enter' && links[chosen]) {
        e.preventDefault();
        location.href = links[chosen].href;
      } else if (e.key === 'Escape') {
        box.hidden = true;
      }
    });
    document.addEventListener('click', function (e) { if (!form.contains(e.target)) box.hidden = true; });
  }

  function searchPage(results) {
    var input = document.querySelector('main form[role=search] input');
    input.value = new URLSearchParams(location.search).get('q') || '';
    function show() {
      var q = input.value;
      loadIndex(function () {
        if (input.value !== q) return;
        var found = search(q);
        results.innerHTML = !q.trim() ? '' : !found.length ? nothing(q) : GROUPS.map(function (g) {
          var mine = found.filter(function (row) { return row.kind === g[0]; });
          if (!mine.length) return '';
          return '<h2>' + g[1] + ' <span class="count">' + mine.length + '</span></h2>' + mine.slice(0, GROUP).map(hit).join('') + (mine.length > GROUP ? '<p class="more">and ' + (mine.length - GROUP) + ' more. Add a word to narrow them.</p>' : '');
        }).join('');
      });
    }
    input.addEventListener('input', show);
    show();
  }

  function slashKey(input) {
    document.addEventListener('keydown', function (e) {
      if (e.key !== '/' || typing(e.target)) return;
      e.preventDefault();
      input.focus();
    });
  }

  var REPORT = [
    ['Page', function (d) { return d.title + ' (' + d.path + ')'; }],
    ['Part', function (d, part) { return part.name; }],
    ['Record ids', function (d, part) { return part.records || 'none'; }],
    ['Release', function (d) { return d.release; }],
    ['Source commit', function (d) { return d.commit || 'not known'; }],
    ['Built', function (d) { return d.built; }],
    ['Copy', function (d) { return d.copy; }],
    ['Setup', function (d) { return d.setup; }],
    ['Settings read on', function (d) { return d.read; }],
  ];
  var BLOCKED = 'Your browser blocked copying, so the report is selected. Press Ctrl+C to copy it.';

  function unique(ids) {
    return ids.split(/\s+/).filter(function (id, i, all) { return id && all.indexOf(id) === i; }).join(' ');
  }

  function reportPanel(panel) {
    var d = panel.dataset;
    var choice = panel.querySelector('.part');
    var words = panel.querySelector('.words');
    var text = panel.querySelector('.text');
    var said = panel.querySelector('[role=status]');
    var headings = [].filter.call(document.querySelectorAll('main [data-records]'), function (h) { return h.dataset.records.trim(); });
    var parts = [{ name: 'The whole page', records: unique(d.records || headings.map(function (h) { return h.dataset.records; }).join(' ')) }].concat(headings.map(function (h) {
      return { name: h.textContent.replace(/\s+/g, ' ').trim(), records: h.dataset.records };
    }));
    choice.innerHTML = parts.map(function (p, i) { return '<option value="' + i + '">' + esc(p.name) + '</option>'; }).join('');
    function write() {
      var part = parts[choice.value];
      text.value = ['What is wrong: ' + (words.value.trim() || '(write it in the box above)'), '', 'For the team: please leave this as it is']
        .concat(REPORT.filter(function (line) { return line[1](d, part) !== undefined; }).map(function (line) { return line[0] + ': ' + line[1](d, part); })).join('\n');
      said.textContent = '';
    }
    function blocked() {
      text.focus();
      text.select();
      said.textContent = BLOCKED;
    }
    choice.addEventListener('change', write);
    words.addEventListener('input', write);
    panel.querySelector('button').addEventListener('click', function () {
      write();
      try {
        navigator.clipboard.writeText(text.value).then(function () { said.textContent = 'Copied.'; }, blocked);
      } catch (e) {
        blocked();
      }
    });
    write();
  }

  function jsonAttr(el, name) {
    var value = el.getAttribute(name);
    return value ? JSON.parse(value) : null;
  }
  function allows(onlyWhen, answers) {
    return !onlyWhen || [].concat(onlyWhen).some(function (set) {
      return Object.keys(set).every(function (id) { return !(id in answers) || answers[id] === set[id]; });
    });
  }
  function settles(tag, answers) { return tag.split('=')[0] in answers; }
  function fits(tag, answers) {
    var setting = tag.split('=');
    return !settles(tag, answers) || answers[setting[0]] === setting[1];
  }

  function shownTags(mark, answers) {
    var groups = [];
    var prefix = mark.ownerSVGElement ? mark.ownerSVGElement.querySelectorAll('[data-prefix="' + mark.dataset.prefix + '"][data-tag]') : mark.parentElement.querySelectorAll('[data-tag]');
    prefix.forEach(function (t) {
      (groups[t.dataset.group] = groups[t.dataset.group] || []).push(t.dataset.tag);
    });
    var live = groups.filter(function (g) { return g.every(function (t) { return fits(t, answers); }); });
    var sure = live.some(function (g) { return g.every(function (t) { return settles(t, answers); }); });
    return groups.map(function (g) { return sure || live.indexOf(g) < 0 ? [] : g.filter(function (t) { return !settles(t, answers); }); });
  }
  function kept(mark, answers) {
    var shown = shownTags(mark, answers);
    var group = +mark.dataset.group;
    if (mark.dataset.tag) return shown[group].indexOf(mark.dataset.tag) >= 0;
    return shown[group].length > 0 && shown.slice(0, group).some(function (s) { return s.length; });
  }
  function ruledOut(el, answers) {
    for (var at = el.closest('[data-only-when]'); at; at = at.parentElement.closest('[data-only-when]')) {
      if (!allows(jsonAttr(at, 'data-only-when'), answers)) return true;
    }
    return false;
  }

  function narrowing(form) {
    var questions = [].map.call(form.querySelectorAll('fieldset'), function (box) {
      return { box: box, id: box.dataset.setting, appliesWhen: jsonAttr(box, 'data-applies-when'), reason: box.querySelector('.ruled-out') };
    });
    var drawings = [];
    for (var el = form.nextElementSibling; el && el.matches('figure.diagram, [data-route], .diagram-anchor'); el = el.nextElementSibling) {
      if (el.matches('.diagram-anchor')) continue;
      if (el.hasAttribute('data-route')) drawings[drawings.length - 1].routes.push(el);
      else drawings.push({ full: el, routes: [] });
    }
    var stepTags = [];
    for (; el && el.matches('h3, ol.steps, .under-drawing'); el = el.nextElementSibling) stepTags.push.apply(stepTags, el.querySelectorAll('.tag [data-group]'));
    function routeLeft(d, answers) {
      var left = d.routes.filter(function (r) { return allows(jsonAttr(r, 'data-answers'), answers); });
      return left.length === 1 ? left[0] : null;
    }
    function tagsShow(id, answers) {
      return drawings.some(function (d) {
        return !routeLeft(d, answers) && [].some.call(d.full.querySelectorAll('[data-tag^="' + id + '="]'), function (t) { return kept(t, answers) && !ruledOut(t, answers); });
      });
    }
    function chosen(locked) {
      var answers = {};
      questions.forEach(function (q) {
        var picked = q.box.querySelector('input:checked');
        if (!locked[q.id] && picked && picked.value) answers[q.id] = picked.value;
      });
      return answers;
    }
    function without(answers, id) {
      var rest = Object.assign({}, answers);
      delete rest[id];
      return rest;
    }
    function lockedBy(answers) {
      var locked = {};
      questions.forEach(function (q) {
        if (q.appliesWhen && !allows(q.appliesWhen, answers) && !tagsShow(q.id, without(answers, q.id))) locked[q.id] = true;
      });
      return locked;
    }
    function update() {
      var locked = {};
      for (var pass = 0; pass <= questions.length; pass++) {
        var next = lockedBy(chosen(locked));
        if (JSON.stringify(next) === JSON.stringify(locked)) break;
        locked = next;
      }
      var answers = chosen(locked);
      questions.forEach(function (q) {
        q.box.disabled = !!locked[q.id];
        if (q.reason) q.reason.hidden = !locked[q.id];
        if (locked[q.id]) q.box.querySelector('input[value=""]').checked = true;
      });
      drawings.forEach(function (d) {
        var route = routeLeft(d, answers);
        d.full.hidden = !!route;
        d.routes.forEach(function (r) {
          var appears = r.hidden && r === route;
          r.hidden = r !== route;
          if (appears) anchorInView(r);
        });
        d.full.querySelectorAll('[data-only-when]').forEach(function (g) { g.classList.toggle('faded', !allows(jsonAttr(g, 'data-only-when'), answers)); });
        d.full.querySelectorAll('[data-prefix]').forEach(function (m) { m.classList.toggle('dropped', !kept(m, answers)); });
      });
      stepTags.forEach(function (m) { m.classList.toggle('dropped', !kept(m, answers)); });
    }
    form.addEventListener('change', update);
    update();
  }

  // shortcut: centres the first anchor only; centre the span of all anchors once a timeline counts from two days.
  function anchorInView(figure) {
    var anchor = figure.querySelector('[data-anchor]');
    if (!anchor || figure.scrollWidth <= figure.clientWidth) return;
    var r = anchor.getBoundingClientRect();
    figure.scrollLeft += (r.left + r.right) / 2 - figure.getBoundingClientRect().left - figure.clientLeft - figure.clientWidth / 2;
  }

  var FEATURES = [
    ['form[role=search] .hits', quickFind],
    ['#results', searchPage],
    ['.masthead input', slashKey],
    ['.report', reportPanel],
    ['form.questions', narrowing],
    ['figure.diagram', anchorInView],
  ];
  FEATURES.forEach(function (f) { document.querySelectorAll(f[0]).forEach(f[1]); });
})();
