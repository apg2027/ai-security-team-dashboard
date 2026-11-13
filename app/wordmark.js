/* The SCYLAX wordmark: geometric capitals drawn as a double inline outline in a chrome gradient,
   with the bladed Λ for the A and a few small glints, after the brand artwork.

   Any element with [data-wordmark] is replaced by the mark (its aria-label stays as the name).
   Each letter group is stroked twice: a wide stroke in the chrome gradient, then a thin stroke in
   the background colour down its middle, which splits it into two fine lines. The background
   colour comes from --wm-gap so the mark works on any surface. Positions are measured from the
   rendered font, so the Λ and the X sit where the font puts the letters around them. */
(function () {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  // The bladed Λ: 149 x 154 units, apex at the top, the blade cutting in from the right leg.
  const A_PATH = "M0 154 64 0h21l64 154h-20L75 17l-33 81 28 11-34 9-16 36Z";
  const FONT = 100, CAP = 70;           // Jost's capitals are 0.7 of the em
  const OUTER = 10, INNER = 3.2, TRACK = 14;
  let serial = 0;

  const el = (name, attrs, parent) => {
    const node = document.createElementNS(NS, name);
    Object.entries(attrs || {}).forEach(([k, v]) => node.setAttribute(k, v));
    if (parent) parent.appendChild(node);
    return node;
  };

  function build(host) {
    const id = "wm" + (++serial);
    host.textContent = "";
    host.classList.add("wordmark");
    if (!host.hasAttribute("role")) host.setAttribute("role", "img");
    if (!host.getAttribute("aria-label")) host.setAttribute("aria-label", "Scylax");

    const svg = el("svg", { class: "wm-svg", "aria-hidden": "true", focusable: "false" }, host);
    const defs = el("defs", {}, svg);
    const grad = el("linearGradient", { id: id + "-chrome", x1: "0", y1: "0", x2: "0", y2: "1" }, defs);
    [["0", "--wm-hi"], [".42", "--wm-mid"], [".56", "--wm-lo"], ["1", "--wm-hi"]].forEach(([o, v]) =>
      el("stop", { offset: o, style: `stop-color: var(${v})` }, grad));
    const glow = el("radialGradient", { id: id + "-glint" }, defs);
    el("stop", { offset: "0", style: "stop-color: var(--wm-glint); stop-opacity: .95" }, glow);
    el("stop", { offset: "1", style: "stop-color: var(--wm-glint); stop-opacity: 0" }, glow);

    const layers = ["wm-outer", "wm-inner"].map((cls) => el("g", { class: cls }, svg));
    layers[0].setAttribute("stroke", `url(#${id}-chrome)`);
    const glints = el("g", { class: "wm-glints" }, svg);

    // Lay out against the first layer, then copy the positions to the second.
    const lay = layers[0];
    const head = el("text", { x: "0", y: String(CAP), class: "wm-text" }, lay);
    head.textContent = "SCYL";
    const tail = el("text", { y: String(CAP), class: "wm-text" }, lay);
    tail.textContent = "X";
    const s = CAP / 154;
    const a = el("path", { d: A_PATH, class: "wm-a" }, lay);

    function place() {
      const headW = head.getComputedTextLength();
      const scyW = (() => { const t = el("text", { class: "wm-text" }, lay); t.textContent = "SCY"; const w = t.getComputedTextLength(); t.remove(); return w; })();
      const ax = headW + TRACK * 0.6;
      const aw = 149 * s;
      const xx = ax + aw + TRACK * 1.2;
      a.setAttribute("transform", `translate(${ax.toFixed(1)} 0) scale(${s.toFixed(4)})`);
      tail.setAttribute("x", xx.toFixed(1));
      const width = xx + tail.getComputedTextLength() - TRACK;   // the tracking after the last letter is not part of the mark

      layers[1].innerHTML = lay.innerHTML;                         // same letters, thin stroke in the gap colour
      // Just enough room for the stroke; the glints are allowed to spill over the box.
      const pad = OUTER * 0.6;
      svg.setAttribute("viewBox", `${-pad} ${-pad} ${(width + pad * 2).toFixed(1)} ${(CAP + pad * 2).toFixed(1)}`);
      host.style.setProperty("--wm-ratio", ((width + pad * 2) / (CAP + pad * 2)).toFixed(4));

      // Glints where light would catch: the top of the L, the apex of the Λ, the top of the X.
      glints.textContent = "";
      [[scyW + 6, 0, 1], [ax + aw / 2, 0, 1.25], [xx + tail.getComputedTextLength() - TRACK - 6, 0, 0.85]].forEach(([x, y, k], i) => {
        const g = el("g", { class: "wm-glint", transform: `translate(${x.toFixed(1)} ${y}) scale(${k})`, style: `--i:${i}` }, glints);
        el("circle", { r: "11", fill: `url(#${id}-glint)` }, g);
        el("path", { d: "M0 -17 1.3 -1.3 17 0 1.3 1.3 0 17 -1.3 1.3 -17 0 -1.3 -1.3Z", class: "wm-star" }, g);
      });
    }
    place();
    host._wmPlace = place;
  }

  function buildAll(root) {
    (root || document).querySelectorAll("[data-wordmark]").forEach((host) => { if (!host.querySelector(".wm-svg")) build(host); });
  }
  buildAll();
  // The font arrives after first paint; measure again once it has.
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => document.querySelectorAll(".wordmark").forEach((h) => h._wmPlace && h._wmPlace()));
  }
  window.ScylaxWordmark = { build: buildAll };
})();
