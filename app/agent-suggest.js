/* Suggested lead agents on the New work → Mission form.

   As the goal is typed, /api/work/suggest (agent_suggest.py) ranks the crew by role and by what is on each Library
   shelf, and the best few appear under the goal as chips with the reason. A chip ticks or unticks that agent's
   checkbox; "Use these" ticks exactly the suggested agents. Either way the change goes through the same checkboxes
   the owner would click, so work.js sees an ordinary change. Nothing is ticked without a click. */
(function () {
  'use strict';
  const form = document.getElementById('work-mission-form');
  const goal = form && form.querySelector('textarea[name="goal"]');
  if (!form || !goal) return;

  const box = document.createElement('div');
  box.className = 'wk-suggest';
  box.hidden = true;
  box.setAttribute('aria-live', 'polite');
  goal.closest('.wk-field').after(box);

  let timer = null, asked = '', shown = [];
  const box_of = key => form.querySelector(`input[name="workers"][value="${CSS.escape(key)}"]`);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  function tick(key, on) {
    const input = box_of(key);
    if (!input || input.checked === on) return;
    input.checked = on;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function paint() {
    box.replaceChildren();
    if (!shown.length) { box.hidden = true; return; }
    box.hidden = false;
    box.appendChild(el('span', 'wk-suggest-label', 'Suggested'));
    shown.forEach(a => {
      const on = !!box_of(a.key)?.checked;
      const chip = el('button', 'wk-suggest-chip' + (on ? ' is-on' : ''));
      chip.type = 'button';
      chip.dataset.key = a.key;
      chip.setAttribute('aria-pressed', String(on));
      chip.title = (a.reasons || []).join(' · ');
      chip.appendChild(el('b', null, a.name));
      if (a.role) chip.appendChild(el('small', null, a.role));
      box.appendChild(chip);
    });
    const all = el('button', 'wk-suggest-use', 'Use these');
    all.type = 'button';
    box.appendChild(all);
    const why = shown[0]?.reasons?.slice(-1)[0];
    if (why) box.appendChild(el('p', 'wk-suggest-why', `${shown[0].name}: ${why}`));
  }

  async function ask() {
    const q = goal.value.trim();
    if (q.length < 8) { shown = []; asked = ''; paint(); return; }
    if (q === asked) return;
    asked = q;
    try {
      const r = await fetch('/api/work/suggest?q=' + encodeURIComponent(q), { cache: 'no-store' });
      const d = await r.json();
      if (q !== goal.value.trim()) return;           // typed on while this was in the air
      shown = (d.agents || []).filter(a => box_of(a.key));
      paint();
    } catch (_) { /* suggestions are optional */ }
  }

  goal.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(ask, 450); });
  box.addEventListener('click', e => {
    const chip = e.target.closest('.wk-suggest-chip');
    if (chip) { tick(chip.dataset.key, !box_of(chip.dataset.key)?.checked); paint(); return; }
    if (e.target.closest('.wk-suggest-use')) {
      const want = new Set(shown.map(a => a.key));
      form.querySelectorAll('input[name="workers"]').forEach(i => tick(i.value, want.has(i.value)));
      paint();
    }
  });
  form.addEventListener('change', e => { if (e.target.name === 'workers' && shown.length) paint(); });
  // A fresh form (reset after a mission is created) starts with no suggestions.
  form.addEventListener('reset', () => { shown = []; asked = ''; paint(); });
})();
