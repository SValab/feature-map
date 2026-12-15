(function () {
  'use strict';
  const front = document.querySelector('main.front');
  const stage = front.querySelector('.stage');
  if (!stage) return;
  const $ = (selector, root = front) => root.querySelector(selector);
  const $$ = (selector, root = front) => [...root.querySelectorAll(selector)];

  const roomForPicture = matchMedia('(min-width:47.5rem)');
  const READING_SPEED = 230;
  const DEEPEST = 60;
  const FADE = { from: 400, over: 170 };
  const PICKED = 5;
  const PRODUCT = 'product';

  const remembered = {
    get(key) {
      try { return localStorage.getItem(`manual-${key}`); } catch { return null; }
    },
    set(key, value) {
      try { localStorage.setItem(`manual-${key}`, value); } catch { return; }
    },
  };

  const world = $('.world');
  const levels = $('.levels');
  const movement = $('.movement');
  const words = $('.words');
  const escaped = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const places = new Map([world, ...$$('.zone,.task')].map((el) => {
    const [x, y, w, h] = el.dataset.rect.split(' ').map(Number);
    const isTask = el.classList.contains('task');
    const isArea = el.classList.contains('zone');
    return [el.dataset.id, { id: el.dataset.id, el, x, y, w, h, isTask, isArea, face: $(isTask ? ':scope>.face' : ':scope>.cover', el), inside: $(':scope>.inside', el) }];
  }));
  const boxes = [...places.values()].filter((p) => p.isTask || p.isArea);
  const farOnly = $$('.world>svg.far,.world>.says,.colhead,.person,.system,.frame>b');
  const hashId = () => {
    try { return decodeURIComponent(location.hash.slice(1)); } catch { return ''; }
  };

  let here = places.has(hashId()) ? hashId() : PRODUCT;
  let camera = { k: 1, x: 0, y: 0 };
  let frame = 0;
  let landing = null;
  let moves = true;
  let view = 'words';

  const size = () => ({ w: stage.clientWidth, h: stage.clientHeight });
  function fit(id) {
    const r = places.get(id);
    const s = size();
    const air = id === PRODUCT ? 1.03 : 1.06;
    const closest = id === PRODUCT ? FADE.from / boxes.find((b) => b.isArea).w : Infinity;
    const k = Math.min((s.w - 100) / (r.w * air), (s.h - 70) / (r.h * air), closest);
    return { k, x: r.x + r.w / 2, y: r.y + r.h / 2 + 22 / k };
  }
  const part = (n) => Math.min(1, Math.max(0, n));

  function draw() {
    const s = size();
    const { k, x, y } = camera;
    world.style.transform = `translate(${s.w / 2 - x * k}px,${s.h / 2 - y * k}px) scale(${k})`;
    for (const b of boxes) {
      const open = part((b.w * k - FADE.from) / FADE.over);
      b.face.style.opacity = 1 - open;
      b.face.style.visibility = open === 1 ? 'hidden' : '';
      b.inside.style.opacity = open;
      b.inside.style.visibility = open === 0 ? 'hidden' : 'visible';
      b.inside.classList.toggle('live', open > 0.5);
      if (b.isArea) b.el.style.setProperty('--edge-width', `${Math.min(2, 2.4 / k)}px`);
    }
    const area = boxes.find((b) => b.isArea);
    const far = part(1 - (area.w * k - 620) / 260);
    for (const el of farOnly) {
      el.style.opacity = far === 1 ? '' : far;
      el.style.visibility = far === 0 ? 'hidden' : '';
    }
  }

  function placeInView() {
    const s = size();
    const within = (b) => b.x <= camera.x && camera.x <= b.x + b.w && b.y <= camera.y && camera.y <= b.y + b.h && Math.max(b.w * camera.k / s.w, b.h * camera.k / s.h) > 0.55;
    return (boxes.find((b) => b.isTask && within(b)) || boxes.find((b) => b.isArea && within(b)) || { id: PRODUCT }).id;
  }

  function outer() {
    const place = places.get(landing ? landing.id : here);
    return place.isTask ? place.el.dataset.area : PRODUCT;
  }

  function showLevels() {
    const place = places.get(here);
    const task = place.isTask ? place : null;
    const area = task ? places.get(task.el.dataset.area) : place.isArea ? place : null;
    const level = task ? 3 : area ? 2 : 1;
    const go = (p) => `<button type="button" data-go="${escaped(p.id)}">${escaped(p.el.dataset.name)}</button>`;
    const row = (n, html, about) => `<li data-level="${n}" class="${n === level ? 'now' : n < level ? 'past' : ''}"${n === level ? ' aria-current="step"' : ''}>${html}<small>${about}</small></li>`;
    levels.style.setProperty('--tint', area ? `var(--${area.el.dataset.tint})` : 'var(--yellow)');
    levels.innerHTML = [
      row(1, `<button type="button" data-go="${PRODUCT}">The whole product</button>`, 'Who takes part, its areas, and what it works with'),
      row(2, area ? go(area) : '<span>A business area</span>', 'Its tasks and how they lead to each other'),
      row(3, task ? go(task) : '<span>A task</span>', 'How it starts, ends, and what comes next'),
      row(4, area ? `<a href="${escaped($(task ? '.full' : ':scope>.cover', place.el).getAttribute('href'))}">The full page</a>` : '<span>The full page</span>', area && !task ? 'Every task, rule, and message of this area' : 'Every step, rule, and message'),
    ].join('');
  }

  const addressOf = (id) => `${location.pathname}${location.search}${id === PRODUCT ? '' : `#${id}`}`;
  function arrive(id, how) {
    here = id;
    showLevels();
    if (how) history[how]({}, '', addressOf(id));
  }

  function keepFocus(had) {
    if (had && !had.checkVisibility({ visibilityProperty: true })) (places.get(here).inside || stage).focus({ preventScroll: true });
  }

  function stopMoving() {
    cancelAnimationFrame(frame);
    landing = null;
  }

  function fly(id, push = true) {
    stopMoving();
    const focused = stage.contains(document.activeElement) ? document.activeElement : null;
    const from = { ...camera };
    const to = fit(id);
    const land = () => {
      stopMoving();
      camera = fit(id);
      draw();
      arrive(id, push && id !== here && 'pushState');
      keepFocus(focused);
    };
    if (!moves) {
      land();
      world.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 180 });
      return;
    }
    landing = { id, now: land };
    const distance = Math.hypot(to.x - from.x, to.y - from.y) * Math.min(to.k, from.k) / size().w;
    const sameDepth = Math.abs(Math.log(to.k / from.k)) < 1;
    const stepBack = distance > 0.5 && sameDepth ? Math.min(1.6, distance * 0.6) : 0;
    const lasts = 650 + Math.min(700, distance * 500);
    const began = performance.now();
    const step = (now) => {
      const u = part((now - began) / lasts);
      const eased = u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2;
      const k = Math.exp(Math.log(from.k) + (Math.log(to.k) - Math.log(from.k)) * eased - stepBack * Math.sin(Math.PI * eased));
      const along = !stepBack && Math.abs(to.k - from.k) > 1e-6 ? (1 / k - 1 / from.k) / (1 / to.k - 1 / from.k) : eased;
      camera = { k, x: from.x + (to.x - from.x) * along, y: from.y + (to.y - from.y) * along };
      draw();
      if (u < 1) frame = requestAnimationFrame(step);
      else land();
    };
    frame = requestAnimationFrame(step);
  }

  function settle() {
    const now = placeInView();
    if (now !== here) arrive(now, 'replaceState');
  }

  function zoomAt(px, py, factor) {
    stopMoving();
    const s = size();
    const k = Math.min(DEEPEST, Math.max(fit(PRODUCT).k, camera.k * factor));
    const x = camera.x + (px - s.w / 2) / camera.k;
    const y = camera.y + (py - s.h / 2) / camera.k;
    camera = k === fit(PRODUCT).k ? fit(PRODUCT) : { k, x: x - (px - s.w / 2) / k, y: y - (py - s.h / 2) / k };
    draw();
    settle();
  }

  function showOnly(id) {
    const chosen = $(`.world [data-show="${id}"][aria-pressed="true"]`) ? '' : id;
    const source = chosen ? document.getElementById(chosen) : null;
    const picker = $('.lens details');
    if (picker) {
      const summary = $('summary', picker);
      summary.textContent = source ? $('span', source).textContent : 'Everyone';
      if (picker.contains(document.activeElement)) summary.focus();
      picker.open = false;
    }
    $$('[data-show]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.show === chosen)));
    const touches = (b) => {
      if (!source) return true;
      if ('who' in source.dataset) return b.el.dataset.who.split('|').includes(source.dataset.who);
      return !source.dataset.areas || source.dataset.areas.split(' ').includes(b.isTask ? b.el.dataset.area : b.id);
    };
    boxes.forEach((b) => b.el.classList.toggle('dim', !touches(b)));
    $$('.thread').forEach((t) => t.classList.toggle('shown', t.dataset.of === chosen));
  }

  function setMovement(on) {
    moves = on;
    movement.setAttribute('aria-checked', String(on));
    front.classList.toggle('still', !on);
  }

  function showDetail(n) {
    words.dataset.detail = n;
    $$('.stops button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.detail) === n)));
    const count = `${$('.lead').innerText} ${words.innerText.slice($('.dial').innerText.length)}`.split(/\s+/).filter(Boolean).length;
    const seconds = Math.max(5, Math.round(count / READING_SPEED * 12) * 5);
    const minutes = Math.round(seconds / 60);
    $('.dial p').textContent = `${count} words, about ${seconds < 60 ? `${seconds} seconds` : `${minutes} minute${minutes === 1 ? '' : 's'}`} to read.`;
  }

  function findInWords(id) {
    const place = places.get(id);
    if (place.isTask && Number(words.dataset.detail) < 3) showDetail(3);
    if (id !== PRODUCT) document.getElementById(id).scrollIntoView();
  }

  function fitLabels() {
    let labels = $$('.cover,.gate,.detail>.title');
    for (let percent = 95; percent > 0; percent -= 5) {
      labels = labels.filter((el) => el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth);
      if (!labels.length) break;
      for (const el of labels) el.style.setProperty('--fit', percent / 100);
    }
  }

  function show(chosen) {
    view = roomForPicture.matches ? chosen : 'words';
    front.dataset.view = view;
    document.body.classList.toggle('picture', view === 'picture');
    $$('[data-view]', $('.views')).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
    if (view === 'picture') {
      fitLabels();
      camera = fit(here);
      draw();
    } else {
      showDetail(Number(words.dataset.detail));
      findInWords(here);
    }
  }

  const fingers = new Map();
  let drag = null;
  let dragged = false;
  const spread = () => {
    const [a, b] = fingers.values();
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  stage.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragged = false;
    drag = fingers.size === 1 ? { x: e.clientX, y: e.clientY, at: { ...camera } } : null;
  });
  addEventListener('pointermove', (e) => {
    if (!fingers.has(e.pointerId)) return;
    const before = fingers.size === 2 ? spread() : 0;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 2) {
      dragged = true;
      const [a, b] = fingers.values();
      const r = stage.getBoundingClientRect();
      if (moves && before) zoomAt((a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, spread() / before);
      return;
    }
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!dragged && Math.hypot(dx, dy) < PICKED) return;
    dragged = true;
    stopMoving();
    stage.classList.add('dragged');
    camera = { ...camera, x: drag.at.x - dx / camera.k, y: drag.at.y - dy / camera.k };
    draw();
  });
  const lift = (e) => {
    if (!fingers.delete(e.pointerId)) return;
    if (dragged && !fingers.size) settle();
    drag = null;
    stage.classList.remove('dragged');
  };
  addEventListener('pointerup', lift);
  addEventListener('pointercancel', lift);
  stage.addEventListener('dragstart', (e) => e.preventDefault());

  stage.addEventListener('wheel', (e) => {
    const outOfRoom = e.deltaY > 0 && camera.k <= fit(PRODUCT).k * 1.001;
    if (!moves || scrollY > 1 || outOfRoom) return;
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0016));
  }, { passive: false });

  stage.addEventListener('focusin', (e) => {
    if (e.target.matches('.stage,.inside') || !e.target.matches(':focus-visible')) return;
    const r = e.target.getBoundingClientRect();
    const s = stage.getBoundingClientRect();
    if (r.left >= s.left && r.right <= s.right && r.top >= s.top && r.bottom <= s.bottom) return;
    stopMoving();
    camera = { ...camera, x: camera.x + (r.left + r.width / 2 - s.left - s.width / 2) / camera.k, y: camera.y + (r.top + r.height / 2 - s.top - s.height / 2) / camera.k };
    draw();
    settle();
  });

  front.addEventListener('click', (e) => {
    if (dragged) {
      dragged = false;
      if (stage.contains(e.target)) return e.preventDefault();
    }
    const hit = (selector) => e.target.closest(selector);
    const newTab = e.ctrlKey || e.metaKey || e.shiftKey;
    const go = hit('[data-go]');
    if (go && !newTab) {
      e.preventDefault();
      return fly(go.dataset.go);
    }
    const zoom = hit('[data-zoom]');
    if (zoom) {
      const s = size();
      return { in: () => zoomAt(s.w / 2, s.h / 2, 1.5), out: () => fly(outer()), all: () => fly(PRODUCT) }[zoom.dataset.zoom]();
    }
    const only = hit('[data-show]');
    if (only) return showOnly(only.dataset.show);
    const wanted = hit('.views [data-view]');
    if (wanted) {
      remembered.set('view', wanted.dataset.view);
      return show(wanted.dataset.view);
    }
    const stop = hit('.stops [data-detail]');
    if (stop) return showDetail(Number(stop.dataset.detail));
    if (hit('.movement')) {
      setMovement(!moves);
      return remembered.set('movement', moves ? 'on' : 'off');
    }
    const task = hit('.task');
    if (task && !hit('a') && here !== task.dataset.id) fly(task.dataset.id);
  });

  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || view !== 'picture' || e.target.closest('input,textarea,select')) return;
    if (here !== PRODUCT || camera.k > fit(PRODUCT).k) fly(outer());
  });
  addEventListener('popstate', () => {
    const id = places.has(hashId()) ? hashId() : PRODUCT;
    if (view === 'picture') fly(id, false);
    else {
      here = id;
      findInWords(id);
    }
  });
  new ResizeObserver(() => {
    if (view !== 'picture') return;
    if (landing) return landing.now();
    camera = fit(here);
    draw();
  }).observe(stage);

  const calmer = matchMedia('(prefers-reduced-motion:reduce)').matches;
  $('.choices').hidden = false;
  $('.dial').hidden = false;
  setMovement((remembered.get('movement') || (calmer ? 'off' : 'on')) === 'on');
  showLevels();
  const showChosen = () => show(remembered.get('view') || 'picture');
  roomForPicture.addEventListener('change', showChosen);
  showChosen();
})();
