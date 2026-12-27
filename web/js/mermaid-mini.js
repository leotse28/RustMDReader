/*!
 * mermaid-mini :: offline diagram renderer for MD Reader
 * Supported DSL:
 *  - flowchart: "flowchart TD|LR|BT|RL" / "graph ...", %% comments,
 *    subgraph (one level), node shapes  id / id["rect"] / id("round") /
 *    id(["stadium"]) / id{"diamond"}, <br/> in labels, edge styles
 *    --- --> -.-> ==> === -.- with |labels| and -. label .-> , chains.
 *  - stateDiagram / stateDiagram-v2: transitions "A --> B : label",
 *    [*] start/end pseudo states, composite states "state X { ... }"
 *    (recursive), state "desc" as id, state id : desc, <<choice|fork|join>>,
 *    notes (single/multi-line), direction LR|RL|TD|BT.
 * Anything else (sequence/class/gantt/pie/er...) returns null so the caller
 * can fall back to showing the source. Full mermaid.js can be vendored at
 * web/vendor/mermaid/mermaid.min.js — markdown.js auto-detects it.
 */
(function (global) {
  "use strict";

  const ESC_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ESC_MAP[c]);
  }

  function supported(src) {
    return /^\s*(flowchart|graph)\b/i.test(String(src || "")) || isStateSrc(src);
  }

  // ---------- label helpers ----------
  function cleanLabel(raw) {
    let s = String(raw == null ? "" : raw).trim();
    if ((s.startsWith('"') && s.endsWith('"') && s.length > 1) ||
        (s.startsWith("'") && s.endsWith("'") && s.length > 1)) {
      s = s.slice(1, -1);
    }
    s = s.replace(/\\"/g, '"').replace(/\\'/g, "'");
    s = s.replace(/<br\s*\/?\s*>/gi, "\n");
    return s.trim();
  }

  function labelLines(label) {
    return String(label).split("\n").filter((l, i, a) => l.trim() !== "" || (i > 0 && i < a.length - 1));
  }

  function textWidth(line, fontSize) {
    let w = 0;
    for (const ch of line) w += ch.charCodeAt(0) > 0x2e80 ? fontSize : fontSize * 0.58;
    return w;
  }

  // ---------- parsing ----------
  const ID_RE = /^[A-Za-z_\u4e00-\u9fff][A-Za-z0-9_\u4e00-\u9fff]*/;

  // Reads a node reference at s[i]: id + optional shape/label.
  // Returns { id, label, shape, next } or null.
  function scanNodeRef(s, i) {
    while (i < s.length && /\s/.test(s[i])) i++;
    const m = s.slice(i).match(ID_RE);
    if (!m) return null;
    const id = m[0];
    i += id.length;
    let label = id, shape = "rect";
    const openers = { "[": "]", "(": ")", "{": "}" };
    while (i < s.length && /\s/.test(s[i])) i++;
    const c = s[i];
    if (c === "[" || c === "(" || c === "{") {
      // stadium: ([ ... ])
      let closer = openers[c];
      let stadium = false;
      if (c === "(" && s[i + 1] === "[") { stadium = true; i++; }
      if (c === "(" && s[i + 1] === "{") { i++; closer = "}"; } // ({"..."}) rare; treat inner
      const depthStart = i;
      i++; // skip opener
      let depth = 1, j = i, quote = null;
      while (j < s.length) {
        const ch = s[j];
        if (quote) { if (ch === quote) quote = null; }
        else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === "[" || ch === "(" || ch === "{") depth++;
        else if (ch === "]" || ch === ")" || ch === "}") {
          depth--;
          if (depth === 0) break;
        }
        j++;
      }
      if (j >= s.length) return { id, label: id, shape: "rect", next: j };
      let inner = s.slice(i, j);
      // skip the closer(s): ']' or ')' or '}', plus stadium's extra ')'
      let end = j + 1;
      if (stadium && s[end] === ")") end++;
      label = cleanLabel(inner);
      shape = c === "{" ? "diamond" : (c === "(" ? "round" : "rect");
      if (stadium) shape = "stadium";
      i = end;
    }
    return { id, label, shape, next: i };
  }

  // Reads an edge operator at s[i]. Returns { style, arrow, label, next } or null.
  function scanEdge(s, i) {
    while (i < s.length && /\s/.test(s[i])) i++;
    let style = null, arrow = false, next = i;
    if (s.startsWith("-.->", i)) { style = "dot"; arrow = true; next = i + 4; }
    else if (s.startsWith("-->", i)) { style = "solid"; arrow = true; next = i + 3; }
    else if (s.startsWith("==>", i)) { style = "thick"; arrow = true; next = i + 3; }
    else if (s.startsWith("---", i)) { style = "solid"; arrow = false; next = i + 3; }
    else if (s.startsWith("===", i)) { style = "thick"; arrow = false; next = i + 3; }
    else if (s.startsWith("-.-", i)) { style = "dot"; arrow = false; next = i + 3; }
    else if (s.startsWith("-.", i)) {
      // dotted with inline label: -. text .->
      const close = s.indexOf(".->", i + 2);
      if (close === -1) return null;
      style = "dot"; arrow = true;
      return { style, arrow, label: cleanLabel(s.slice(i + 2, close)), next: close + 3 };
    }
    else if (s.startsWith("--", i)) {
      // open link with inline label: -- text -->
      const close = s.indexOf("-->", i + 2);
      if (close === -1) return null;
      style = "solid"; arrow = true;
      return { style, arrow, label: cleanLabel(s.slice(i + 2, close)), next: close + 3 };
    }
    else {
      return null;
    }
    // optional |label|
    let label = "";
    let p = next;
    while (p < s.length && /\s/.test(s[p])) p++;
    if (s[p] === "|") {
      const bar = s.indexOf("|", p + 1);
      if (bar !== -1) { label = cleanLabel(s.slice(p + 1, bar)); next = bar + 1; }
    }
    return { style, arrow, label, next };
  }

  function parse(src) {
    const lines = String(src || "").replace(/\r\n?/g, "\n").split("\n");
    let dir = "TD";
    const nodes = new Map();
    const edges = [];
    const subgraphs = [];
    let curSg = null;
    let sgSeq = 0;

    const defineNode = (ref) => {
      let n = nodes.get(ref.id);
      if (!n) {
        n = { id: ref.id, label: ref.label, shape: ref.shape, sg: null };
        nodes.set(ref.id, n);
      } else {
        // keep first shape; update label if a richer one appears later
        if (ref.label && ref.label !== ref.id) n.label = ref.label;
        if (ref.shape !== "rect") n.shape = ref.shape;
      }
      if (curSg) {
        if (n.sg !== curSg.id) { n.sg = curSg.id; }
        if (!curSg.ids.includes(ref.id)) curSg.ids.push(ref.id);
      }
      return n;
    };

    for (let raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith("%%")) continue;

      const dirM = line.match(/^(?:flowchart|graph)\s+(TD|TB|LR|BT|RL)\b/i);
      if (dirM) { dir = dirM[1].toUpperCase(); if (dir === "TB") dir = "TD"; continue; }

      const sgM = line.match(/^subgraph\s+(.+)$/i);
      if (sgM) {
        const rest = sgM[1].trim();
        const ref = scanNodeRef(rest, 0);
        let id, title;
        if (ref && ref.next >= rest.trimEnd().length - 0 && ref.label !== ref.id) {
          id = ref.id; title = ref.label;
        } else if (ref && /^[\w\u4e00-\u9fff-]+$/.test(rest.trim())) {
          id = ref.id; title = ref.id;
        } else {
          id = "sg" + (++sgSeq); title = cleanLabel(rest);
        }
        curSg = { id, title, ids: [] };
        subgraphs.push(curSg);
        continue;
      }
      if (/^end$/i.test(line)) { curSg = null; continue; }

      // statement: node (edge node)*
      let i = 0;
      const first = scanNodeRef(line, i);
      if (!first) continue;
      defineNode(first);
      let cur = first;
      i = first.next;
      for (;;) {
        const e = scanEdge(line, i);
        if (!e) break;
        const nxt = scanNodeRef(line, e.next);
        if (!nxt) break;
        defineNode(nxt);
        edges.push({ from: cur.id, to: nxt.id, style: e.style, arrow: e.arrow, label: e.label });
        cur = nxt;
        i = nxt.next;
      }
    }
    if (!nodes.size) return null;
    return { dir, nodes, edges, subgraphs };
  }

  // ---------- layout ----------
  function layout(g) {
    const { nodes, edges, dir } = g;
    // longest-path layering (depth = longest chain from any source),
    // memoized, with back-edges skipped so cycles cannot inflate layers.
    // state diagrams pass a precomputed DFS-based depth map (g.depthMap)
    // so cyclic state machines keep a sensible top-down flow.
    const depth = {};
    if (g.depthMap) {
      nodes.forEach((n) => { depth[n.id] = g.depthMap[n.id] || 0; });
    } else {
      const radj = {};
      edges.forEach((e) => { (radj[e.to] = radj[e.to] || []).push(e.from); });
      nodes.forEach((n) => { depth[n.id] = 0; });
      const state = {};
      const depthOf = (id) => {
        if (state[id]) return depth[id];
        state[id] = 1;
        let best = 0;
        for (const from of radj[id] || []) {
          if (state[from] === 1) continue; // back-edge
          best = Math.max(best, depthOf(from) + 1);
        }
        state[id] = 2;
        depth[id] = best;
        return best;
      };
      for (const id of nodes.keys()) depthOf(id);
    }

    // layers -> declaration order
    const layers = [];
    for (const id of nodes.keys()) {
      const L = depth[id] || 0;
      (layers[L] = layers[L] || []).push(id);
    }
    for (let k = 0; k < layers.length; k++) if (!layers[k]) layers[k] = [];

    // dummy nodes for edges spanning more than one layer: a long edge is
    // laid out as a chain through an empty slot in each intermediate layer,
    // so long and back edges get their own lane instead of piling up outside
    const chains = new Map();
    edges.forEach((e, idx) => {
      const a = nodes.get(e.from), b = nodes.get(e.to);
      if (!a || !b || a === b) return;
      const La = depth[a.id] || 0, Lb = depth[b.id] || 0;
      if (La === Lb) return;
      const back = La > Lb;
      const upper = back ? b : a, lower = back ? a : b;
      const Lu = depth[upper.id] || 0, Ll = depth[lower.id] || 0;
      const items = [upper.id];
      for (let L = Lu + 1; L < Ll; L++) {
        const did = "__d" + idx + "_" + L;
        const dn = { id: did, layer: L, dummy: true, w: 0, h: 0, x: 0, y: 0, cx: 0, cy: 0 };
        depth[did] = L;
        nodes.set(did, dn);
        (layers[L] = layers[L] || []).push(did);
        items.push(did);
      }
      items.push(lower.id);
      chains.set(e, { items, back });
    });
    g.chains = chains;

    // adjacency along the chains (upper -> lower) for crossing reduction
    const preds = {}, succs = {};
    nodes.forEach((n) => { preds[n.id] = []; succs[n.id] = []; });
    chains.forEach((ch) => {
      for (let i = 0; i + 1 < ch.items.length; i++) {
        succs[ch.items[i]].push(ch.items[i + 1]);
        preds[ch.items[i + 1]].push(ch.items[i]);
      }
    });
    const layerOf = {};
    layers.forEach((ids, L) => ids.forEach((id) => { layerOf[id] = L; }));
    const countCrossings = () => {
      let total = 0;
      for (let L = 0; L + 1 < layers.length; L++) {
        const posL = {}, posN = {};
        layers[L].forEach((id, i) => { posL[id] = i; });
        layers[L + 1].forEach((id, i) => { posN[id] = i; });
        const pairs = [];
        layers[L].forEach((id) => succs[id].forEach((v) => { if (layerOf[v] === L + 1) pairs.push([posL[id], posN[v]]); }));
        for (let i = 0; i < pairs.length; i++) {
          for (let j = i + 1; j < pairs.length; j++) {
            if ((pairs[i][0] - pairs[j][0]) * (pairs[i][1] - pairs[j][1]) < 0) total++;
          }
        }
      }
      // side-switch penalty: when a chain's lanes jump from one side of the
      // column to the other between adjacent layers, the connector sweeps
      // diagonally across the gap band and over every vertical edge in it.
      // Count each switch as one crossing so the ordering search prefers
      // side-consistent lanes.
      const realRange = layers.map((ids) => {
        let rmin = -1, rmax = -1;
        ids.forEach((id, k) => {
          const n = nodes.get(id);
          if (!n.dummy && n.shape !== "note") { if (rmin < 0) rmin = k; rmax = k; }
        });
        return [rmin, rmax];
      });
      chains.forEach((ch) => {
        for (let k = 1; k + 2 < ch.items.length; k++) {
          const a = ch.items[k], b = ch.items[k + 1];
          const La = layerOf[a];
          const ia = layers[La].indexOf(a);
          const ib = layers[La + 1].indexOf(b);
          const ra = realRange[La], rb = realRange[La + 1];
          if (ra[0] < 0 || rb[0] < 0) continue;
          const sa = ia < ra[0] ? -1 : (ia > ra[1] ? 1 : 0);
          const sb = ib < rb[0] ? -1 : (ib > rb[1] ? 1 : 0);
          if (sa * sb === -1) total++;
        }
      });
      return total;
    };
    // barycenter sweeps over all items (real + dummy), keeping the ordering
    // with the fewest crossings
    if (layers.length > 1) {
      const pos = {};
      const snap = () => layers.map((arr) => arr.slice());
      const restore = (s) => s.forEach((arr, L) => { layers[L] = arr.slice(); });
      let best = snap();
      let bestCross = countCrossings();
      for (let iter = 0; iter < 12 && bestCross > 0; iter++) {
        const down = iter % 2 === 0;
        const order = down ? layers.map((_, i) => i) : layers.map((_, i) => layers.length - 1 - i);
        for (const L of order) {
          const ids = layers[L];
          if (ids.length < 2) continue;
          const adjLayer = down ? L - 1 : L + 1;
          if (adjLayer < 0 || adjLayer >= layers.length) continue;
          layers.forEach((arr) => arr.forEach((id, i) => { pos[id] = i; }));
          const scored = ids.map((id, i) => {
            const nb = (down ? preds[id] : succs[id]).filter((x) => layerOf[x] === adjLayer);
            const b = nb.length ? nb.reduce((s, x) => s + pos[x], 0) / nb.length : pos[id];
            return { id, b, i };
          });
          scored.sort((x, y) => (x.b - y.b) || (x.i - y.i));
          layers[L] = scored.map((s) => s.id);
        }
        const c = countCrossings();
        if (c < bestCross) { bestCross = c; best = snap(); }
      }
      restore(best);
      // greedy refinement: barycenter stalls in local minima when many chains
      // share the same endpoints (hub nodes), because every neighbour average
      // ties. Two moves escape them: (1) any pairwise swap inside a layer,
      // and (2) flipping a whole chain's dummy lanes to the other side of
      // the column — a swap inside one layer can never change a chain's
      // side, since every intermediate step costs a crossing. Keep a move
      // only when the total (crossings + side-switch penalty) strictly falls.
      const swapSweep = () => {
        let any = false;
        for (let L = 0; L < layers.length; L++) {
          const ids = layers[L];
          for (let i = 0; i < ids.length; i++) {
            for (let j = i + 1; j < ids.length; j++) {
              const before = countCrossings();
              const t = ids[i]; ids[i] = ids[j]; ids[j] = t;
              if (countCrossings() < before) any = true;
              else { const t2 = ids[i]; ids[i] = ids[j]; ids[j] = t2; }
            }
          }
        }
        return any;
      };
      const flipSweep = () => {
        let any = false;
        chains.forEach((ch, e) => {
          if (ch.items.length < 3) return;
          const before = countCrossings();
          const s = snap();
          let ok = true;
          for (let k = 1; k + 1 < ch.items.length && ok; k++) {
            const did = ch.items[k];
            const arr = layers[layerOf[did]];
            const i = arr.indexOf(did);
            let rmin = -1, rmax = -1;
            arr.forEach((id, q) => {
              const n = nodes.get(id);
              if (!n.dummy && n.shape !== "note") { if (rmin < 0) rmin = q; rmax = q; }
            });
            if (rmin < 0 || (i > rmin && i < rmax)) { ok = false; break; }
            const left = i < rmin;
            const d = left ? rmin - i : i - rmax;
            arr.splice(i, 1);
            let at = left ? rmax - 1 + d : rmin - d;
            at = Math.max(0, Math.min(arr.length, at));
            arr.splice(at, 0, did);
          }
          const after = ok ? countCrossings() : -1;
          if (ok && after < before) any = true;
          else restore(s);
        });
        return any;
      };
      // chain-pair swap: two parallel chains sometimes need their relative
      // order reversed in EVERY shared layer at once — reversing it in one
      // layer alone just moves the crossing to the next gap (net zero, so
      // the pairwise sweep rejects it). Exchanging the two chains' slots in
      // all shared layers is the atomic version of that move.
      const chainSwapSweep = () => {
        let any = false;
        const list = [...chains.entries()].filter(([, ch]) => ch.items.length >= 3);
        for (let i = 0; i < list.length; i++) {
          for (let j = i + 1; j < list.length; j++) {
            const cha = list[i][1], chb = list[j][1];
            const before = countCrossings();
            const s = snap();
            let swapped = false;
            for (let k = 1; k + 1 < cha.items.length; k++) {
              const da = cha.items[k];
              for (let m = 1; m + 1 < chb.items.length; m++) {
                const db = chb.items[m];
                if (layerOf[da] !== layerOf[db]) continue;
                const arr = layers[layerOf[da]];
                const ia = arr.indexOf(da), ib = arr.indexOf(db);
                if (ia < 0 || ib < 0) continue;
                arr[ia] = db; arr[ib] = da;
                swapped = true;
              }
            }
            if (swapped && countCrossings() < before) any = true;
            else restore(s);
          }
        }
        return any;
      };
      let improved = true;
      for (let guard = 0; improved && guard < 8; guard++) {
        const a = swapSweep();
        const b = flipSweep();
        const c = chainSwapSweep();
        improved = a || b || c;
      }
      // "note left of" / "note right of" keep their side of the column
      const noteRank = (n) => (n.shape === "note" ? (n.noteSide === "left" ? 0 : (n.noteSide === "right" ? 2 : 1)) : 1);
      for (let L = 0; L < layers.length; L++) {
        if (layers[L].some((id) => nodes.get(id).shape === "note")) {
          layers[L] = layers[L].slice().sort((x, y) => noteRank(nodes.get(x)) - noteRank(nodes.get(y)));
        }
      }
    }

    // sizes
    const FS = 13, LINE_H = 18, PAD_X = 14, PAD_Y = 10;
    nodes.forEach((n) => {
      n.layer = depth[n.id] || 0;
      if (n.dummy) { n.w = 0; n.h = 0; n.lines = []; return; }
      n.lines = labelLines(n.label);
      if (n.fixed) { n.w = n.fixed.w; n.h = n.fixed.h; return; }
      let w = 40;
      for (const l of n.lines) w = Math.max(w, textWidth(l, FS));
      n.w = Math.round(w + PAD_X * 2);
      n.h = Math.round(n.lines.length * LINE_H + PAD_Y * 2);
      if (n.shape === "diamond") { n.w = Math.round(n.w * 1.45); n.h = Math.round(n.h * 1.6); }
      if (n.shape === "stadium") n.h = Math.round(n.h * 1.15);
      // hub nodes get extra width so their many edge anchors can spread out
      let deg = 0;
      for (const e of edges) if (e.from === n.id || e.to === n.id) deg++;
      if (deg > 4 && n.shape !== "diamond") n.w = Math.max(n.w, 12 * deg + 16);
    });

    const horizontal = dir === "LR" || dir === "RL";
    const GAP_MAIN = 64, GAP_CROSS = 36;
    const crossSize = (n) => (horizontal ? n.h : n.w);
    const mainSize = (n) => (horizontal ? n.w : n.h);

    // main-axis offsets per layer
    const layerMain = [];
    let acc = 0;
    for (let L = 0; L < layers.length; L++) {
      let mw = 0;
      layers[L].forEach((id) => { mw = Math.max(mw, mainSize(nodes.get(id))); });
      layerMain[L] = { off: acc, size: mw };
      acc += mw + GAP_MAIN;
    }
    const totalMain = Math.max(0, acc - GAP_MAIN);

    // cross-axis: real nodes stay centered in their layer, dummy slots spread
    // on either side of them in ordering order
    let maxCross = 0;
    const layerCross = layers.map((ids) => {
      let c = 0;
      ids.forEach((id) => { c += crossSize(nodes.get(id)); });
      c += GAP_CROSS * Math.max(0, ids.length - 1);
      maxCross = Math.max(maxCross, c);
      return c;
    });

    layers.forEach((ids, L) => {
      const items = ids.map((id) => nodes.get(id));
      const anchored = (n) => !n.dummy && n.shape !== "note";
      let firstReal = -1, lastReal = -1;
      items.forEach((n, i) => { if (anchored(n)) { if (firstReal < 0) firstReal = i; lastReal = i; } });
      let layerStart;
      if (firstReal < 0) {
        layerStart = (maxCross - layerCross[L]) / 2;
      } else {
        let realStart = 0, realExtent = 0;
        items.forEach((n, i) => {
          if (i < firstReal) realStart += crossSize(n) + GAP_CROSS;
          else if (i <= lastReal) realExtent += crossSize(n);
        });
        realExtent += GAP_CROSS * Math.max(0, lastReal - firstReal);
        layerStart = maxCross / 2 - (realStart + realExtent / 2);
      }
      let c = layerStart;
      items.forEach((n) => {
        const main = layerMain[L].off + (layerMain[L].size - mainSize(n)) / 2;
        if (horizontal) {
          n.x = dir === "LR" ? main : totalMain - main - n.w;
          n.y = c;
        } else {
          n.y = dir === "TD" ? main : totalMain - main - n.h;
          n.x = c;
        }
        n.cx = n.x + n.w / 2;
        n.cy = n.y + n.h / 2;
        c += crossSize(n) + GAP_CROSS;
      });
    });

    // notes on the same side share one rail (aligned inner edges) so the note
    // column reads as a column instead of a scatter; moving outward only, so
    // a note can never collide with lanes or nodes at its own layer
    {
      const sideNotes = (side) => {
        const list = [];
        layers.forEach((ids) => ids.forEach((id) => {
          const n = nodes.get(id);
          if (n.shape === "note" && n.noteSide === side) list.push(n);
        }));
        return list;
      };
      const alignRail = (list, get, set) => {
        if (list.length < 2) return;
        const rail = Math.max(...list.map(get));
        list.forEach((n) => set(n, rail));
      };
      const rns = sideNotes("right"), lns = sideNotes("left");
      if (!horizontal) {
        alignRail(rns, (n) => n.x, (n, v) => { n.x = v; n.cx = v + n.w / 2; });
        alignRail(lns, (n) => n.x + n.w, (n, v) => { n.x = v - n.w; n.cx = v - n.w / 2; });
      } else {
        alignRail(rns, (n) => n.y, (n, v) => { n.y = v; n.cy = v + n.h / 2; });
        alignRail(lns, (n) => n.y + n.h, (n, v) => { n.y = v - n.h; n.cy = v - n.h / 2; });
      }
    }

    // lane straightening: pull every chain's dummy lanes toward the mean of
    // its chain neighbours so a long edge runs on one steady lane instead of
    // zig-zagging gap by gap (the mermaid/dagre look). The relative order of
    // lanes inside each side is preserved exactly, so the crossing-optimal
    // ordering from the sweep phase is untouched; lanes stay between the
    // node column and the note rail.
    {
      const crossPos = (n) => (horizontal ? n.cy : n.cx);
      const setCross = (n, v) => {
        if (horizontal) { n.cy = v; n.y = v - n.h / 2; }
        else { n.cx = v; n.x = v - n.w / 2; }
      };
      const SP = 36;
      for (let pass = 0; pass < 4; pass++) {
        const des = new Map();
        chains.forEach((ch) => {
          for (let k = 1; k + 1 < ch.items.length; k++) {
            const prev = nodes.get(ch.items[k - 1]);
            const next = nodes.get(ch.items[k + 1]);
            if (prev && next) des.set(ch.items[k], (crossPos(prev) + crossPos(next)) / 2);
          }
        });
        layers.forEach((ids, L) => {
          const items = ids.map((id) => nodes.get(id));
          const reals = items.filter((n) => !n.dummy && n.shape !== "note");
          if (!reals.length) return;
          let colLo = Infinity, colHi = -Infinity;
          reals.forEach((n) => {
            const lo = horizontal ? n.y : n.x;
            colLo = Math.min(colLo, lo);
            colHi = Math.max(colHi, lo + (horizontal ? n.h : n.w));
          });
          // the note rail caps how far out lanes may go at this layer
          let railLo = -Infinity, railHi = Infinity;
          items.forEach((n) => {
            if (n.shape !== "note") return;
            const lo = horizontal ? n.y : n.x;
            const hi = lo + (horizontal ? n.h : n.w);
            if ((lo + hi) / 2 > (colLo + colHi) / 2) railHi = Math.min(railHi, lo - 30);
            else railLo = Math.max(railLo, hi + 30);
          });
          const dummies = items.filter((n) => n.dummy);
          if (!dummies.length) return;
          const right = dummies.filter((n) => crossPos(n) > colHi).sort((a, b) => crossPos(a) - crossPos(b));
          const left = dummies.filter((n) => crossPos(n) < colLo).sort((a, b) => crossPos(b) - crossPos(a));
          const want = (m) => {
            const d = des.get(m.id);
            return Number.isFinite(d) ? d : crossPos(m);
          };
          const packRight = (list) => {
            const n = list.length;
            if (!n) return;
            const xs = list.map(want);
            const inner = colHi + SP;
            let lo = inner;
            for (let i = 0; i < n; i++) { xs[i] = Math.max(xs[i], lo); lo = xs[i] + SP; }
            let hi = railHi;
            for (let i = n - 1; i >= 0; i--) { xs[i] = Math.min(xs[i], hi); hi = xs[i] - SP; }
            lo = inner;
            for (let i = 0; i < n; i++) { xs[i] = Math.max(xs[i], lo); lo = xs[i] + SP; }
            list.forEach((m, i) => setCross(m, xs[i]));
          };
          const packLeft = (list) => {
            const n = list.length;
            if (!n) return;
            const xs = list.map(want);
            const inner = colLo - SP;
            let hi = inner;
            for (let i = 0; i < n; i++) { xs[i] = Math.min(xs[i], hi); hi = xs[i] - SP; }
            let lo = railLo;
            for (let i = n - 1; i >= 0; i--) { xs[i] = Math.max(xs[i], lo); lo = xs[i] + SP; }
            hi = inner;
            for (let i = 0; i < n; i++) { xs[i] = Math.min(xs[i], hi); hi = xs[i] - SP; }
            list.forEach((m, i) => setCross(m, xs[i]));
          };
          packRight(right);
          packLeft(left);
        });
      }
    }

    // actual main-axis extent of each layer, for gap-band edge routing
    const layerLo = [], layerHi = [];
    for (let L = 0; L < layers.length; L++) {
      const off = layerMain[L].off, size = layerMain[L].size;
      layerLo[L] = horizontal ? (dir === "LR" ? off : totalMain - off - size) : (dir === "TD" ? off : totalMain - off - size);
      layerHi[L] = layerLo[L] + size;
    }
    g.layerMain = { lo: layerLo, hi: layerHi };

    const width = horizontal ? totalMain : maxCross;
    const height = horizontal ? maxCross : totalMain;

    // subgraph boxes (single level; members may span layers)
    g.subgraphs.forEach((sg) => {
      const members = sg.ids.map((id) => nodes.get(id)).filter(Boolean);
      if (!members.length) { sg.box = null; return; }
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      members.forEach((n) => {
        x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y);
        x1 = Math.max(x1, n.x + n.w); y1 = Math.max(y1, n.y + n.h);
      });
      const pad = 14, titleH = sg.title ? 22 : 6;
      sg.box = { x: x0 - pad, y: y0 - pad - titleH, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2 + titleH, title: sg.title };
    });

    // grow canvas to include subgraph boxes
    let width_ = width, height_ = height;
    g.subgraphs.forEach((sg) => {
      if (!sg.box) return;
      width_ = Math.max(width_, sg.box.x + sg.box.w);
      height_ = Math.max(height_, sg.box.y + sg.box.h);
    });

    return { width: Math.ceil(width_ + 8), height: Math.ceil(height_ + 8) };
  }

  // ---------- svg ----------
  function bezPoint(p0, p1, p2, p3, t) {
    const u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
  }
  function bezTangent(p0, p1, p2, p3, t) {
    const u = 1 - t;
    const a = 3 * u * u, b = 6 * u * t, c = 3 * t * t;
    return { x: a * (p1.x - p0.x) + b * (p2.x - p1.x) + c * (p3.x - p2.x), y: a * (p1.y - p0.y) + b * (p2.y - p1.y) + c * (p3.y - p2.y) };
  }

  function anchorAt(n, side, off) {
    off = off || 0;
    if (side === "top") return { x: n.cx + off, y: n.y };
    if (side === "bottom") return { x: n.cx + off, y: n.y + n.h };
    if (side === "left") return { x: n.x, y: n.cy + off };
    return { x: n.x + n.w, y: n.cy + off };
  }

  // Curved edge routing: every edge is a chain of cubic S-curves. Edges that
  // span layers pass through the dummy slots layout() created in each
  // intermediate layer; adjacent-layer edges are one S-curve between facing
  // faces; same-layer edges connect side faces; self loops loop out right.
  // Anchors are spread across each node face in the cross-axis order of the
  // other endpoints so edges fan out instead of converging on one point.
  function routeEdges(g) {
    const { nodes, edges, dir } = g;
    const horizontal = dir === "LR" || dir === "RL";
    // mermaid-style connectors: each hop is a cubic S-curve with tangents
    // aligned to the flow axis at both ends. A lane shift spreads across the
    // whole gap band (never a shared midline, so curves in the same gap
    // cannot stack), and hops whose ends align degenerate to straight lines.
    // Lane straightening in layout() keeps long chains on one lane, so most
    // edges are a straight run with gentle S-bends only at the ends.
    const sCurve = (p0, p3, vert) => {
      if (vert) {
        const my = (p0.y + p3.y) / 2;
        return { p0, p1: { x: p0.x, y: my }, p2: { x: p3.x, y: my }, p3 };
      }
      const mx = (p0.x + p3.x) / 2;
      return { p0, p1: { x: mx, y: p0.y }, p2: { x: mx, y: p3.y }, p3 };
    };
    const faceVert = (side) => side === "top" || side === "bottom";
    const chains = g.chains || new Map();
    const lm = g.layerMain || { lo: [], hi: [] };
    const flowPos = (L) => (horizontal ? (dir === "RL" ? lm.lo[L] : lm.hi[L]) : (dir === "BT" ? lm.lo[L] : lm.hi[L]));
    const flowNeg = (L) => (horizontal ? (dir === "RL" ? lm.hi[L] : lm.lo[L]) : (dir === "BT" ? lm.hi[L] : lm.lo[L]));
    const toPt = (main, cross) => (horizontal ? { x: main, y: cross } : { x: cross, y: main });
    const crossOf = (q) => (horizontal ? q.y : q.x);
    // pass 1: classify each edge. Edges that span layers are chains through the
    // dummy slots layout() created: the lane runs straight through each
    // intermediate layer at the dummy's cross position (beside the real nodes)
    // and shifts to the next lane with an S-curve inside the gap between
    // layers, so a chain never cuts a node. Forward chains leave the source's
    // leading face and enter the target's trailing face, back chains the other
    // way.
    const plans = edges.map((e) => {
      const a = nodes.get(e.from), b = nodes.get(e.to);
      if (!a || !b) return null;
      if (a === b) return { kind: "self", a };
      const ch = chains.get(e);
      if (ch) {
        const fwd = !ch.back;
        const seq = fwd ? ch.items : [...ch.items].reverse();
        let exitSide, enterSide;
        if (!horizontal) {
          exitSide = dir === "BT" ? (fwd ? "top" : "bottom") : (fwd ? "bottom" : "top");
          enterSide = exitSide === "top" ? "bottom" : "top";
        } else {
          exitSide = dir === "RL" ? (fwd ? "left" : "right") : (fwd ? "right" : "left");
          enterSide = exitSide === "left" ? "right" : "left";
        }
        const mids = [];
        const midLayers = [];
        for (let i = 1; i < seq.length - 1; i++) {
          const d = nodes.get(seq[i]);
          const dc = crossOf(d);
          const enter = fwd ? flowNeg(d.layer) : flowPos(d.layer);
          const leave = fwd ? flowPos(d.layer) : flowNeg(d.layer);
          mids.push(toPt(enter, dc), toPt(leave, dc));
          midLayers.push(d.layer);
        }
        if (!mids.length) return { kind: "same", a, b, exitSide, enterSide };
        return {
          kind: "chain", a, b, exitSide, enterSide, mids, midLayers,
          nextPt: mids[0],
          prevPt: mids[mids.length - 1],
        };
      }
      let s0, s1;
      if (!horizontal) {
        if (b.cx >= a.cx) { s0 = "right"; s1 = "left"; } else { s0 = "left"; s1 = "right"; }
      } else {
        if (b.cy >= a.cy) { s0 = "bottom"; s1 = "top"; } else { s0 = "top"; s1 = "bottom"; }
      }
      return { kind: "same", a, b, exitSide: s0, enterSide: s1 };
    });
    // spread anchors across each node face, ordered by the other endpoint's
    // cross-axis position so edges fan out without crossing at the face
    const reqs = {};
    const pushReq = (node, side, other, idx, which) => {
      const k = node.id + "|" + side;
      (reqs[k] = reqs[k] || []).push({ node, side, other, idx, which });
    };
    plans.forEach((p, idx) => {
      if (!p || p.kind === "self") return;
      if (p.kind === "chain") {
        pushReq(p.a, p.exitSide, p.nextPt, idx, 0);
        pushReq(p.b, p.enterSide, p.prevPt, idx, 1);
      } else {
        pushReq(p.a, p.exitSide, { x: p.b.cx, y: p.b.cy }, idx, 0);
        pushReq(p.b, p.enterSide, { x: p.a.cx, y: p.a.cy }, idx, 1);
      }
    });
    const anchors = {};
    Object.keys(reqs).forEach((k) => {
      const list = reqs[k];
      const node = list[0].node, side = list[0].side;
      const faceAlongX = side === "top" || side === "bottom";
      const sz = faceAlongX ? node.w : node.h;
      const keyOf = (r) => (faceAlongX ? r.other.x : r.other.y);
      const flowFace = faceAlongX !== horizontal;
      if (flowFace) {
        list.sort((x, y) => (keyOf(x) - keyOf(y)) || (x.idx - y.idx));
      } else {
        // side face: the edge reaching furthest sideways sits highest so the
        // fan of lines spreads without crossing near the face
        const c0 = faceAlongX ? node.cx : node.cy;
        const far = (r) => Math.abs((faceAlongX ? r.other.y : r.other.x) - c0);
        list.sort((x, y) => (far(y) - far(x)) || (x.idx - y.idx));
      }
      // keep anchors near the face centre when there are few edges, spread
      // them wider as the count grows, never past the face itself
      const usable = Math.max(0, Math.min(sz - 14, 40 * (list.length - 1)));
      list.forEach((r, i) => {
        const off = list.length > 1 ? (-usable / 2 + (usable * i) / (list.length - 1)) : 0;
        anchors[r.idx + "|" + r.which] = anchorAt(node, side, off);
      });
    });
    edges.forEach((e, idx) => {
      e._route = null;
      const p = plans[idx];
      if (!p) return;
      if (p.kind === "self") {
        const a = p.a;
        const x = a.x + a.w, y = a.cy;
        e._route = {
          self: true,
          segs: [{ p0: { x, y: y - 6 }, p1: { x: x + 30, y: y - 22 }, p2: { x: x + 30, y: y + 22 }, p3: { x, y: y + 6 } }],
        };
        return;
      }
      const p0 = anchors[idx + "|0"], p3 = anchors[idx + "|1"];
      if (p.kind === "chain") {
        const pts = [p0, ...p.mids, p3];
        const segs = [];
        for (let i = 0; i + 1 < pts.length; i++) {
          const vert = i === 0 ? faceVert(p.exitSide) : i === pts.length - 2 ? faceVert(p.enterSide) : !horizontal;
          segs.push(sCurve(pts[i], pts[i + 1], vert));
        }
        e._route = { segs };
        return;
      }
      e._route = { segs: [sCurve(p0, p3, faceVert(p.exitSide))] };
    });
  }

  function routeSamples(route) {
    const pts = [];
    let total = 0;
    route.segs.forEach((s) => {
      const N = 24;
      let prev = null;
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const p = bezPoint(s.p0, s.p1, s.p2, s.p3, t);
        const tan = bezTangent(s.p0, s.p1, s.p2, s.p3, t);
        if (prev) total += Math.hypot(p.x - prev.x, p.y - prev.y);
        pts.push({ x: p.x, y: p.y, tx: tan.x, ty: tan.y, len: total });
        prev = p;
      }
    });
    return { pts, total };
  }

  function routeAt(samples, frac) {
    const target = samples.total * frac;
    const pts = samples.pts;
    let i = 1;
    while (i < pts.length - 1 && pts[i].len < target) i++;
    const a = pts[i - 1], b = pts[i];
    const span = b.len - a.len || 1;
    const k = Math.max(0, Math.min(1, (target - a.len) / span));
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, tx: a.tx + (b.tx - a.tx) * k, ty: a.ty + (b.ty - a.ty) * k };
  }

  function routePathD(route, ox, oy) {
    const f = (v, o) => (v + o).toFixed(1);
    let d = "";
    route.segs.forEach((s, i) => {
      if (i === 0) d += `M${f(s.p0.x, ox)},${f(s.p0.y, oy)}`;
      d += ` C${f(s.p1.x, ox)},${f(s.p1.y, oy)} ${f(s.p2.x, ox)},${f(s.p2.y, oy)} ${f(s.p3.x, ox)},${f(s.p3.y, oy)}`;
    });
    return d;
  }

  function emitEdgeLabel(out, lb, ox, oy) {
    const r = lb.rect;
    const lx = lb.cx + ox, ly = lb.cy + oy;
    out.push(`<rect class="me-elabel-bg" x="${(r.x + ox).toFixed(1)}" y="${(r.y + oy).toFixed(1)}" width="${r.w.toFixed(1)}" height="${r.h.toFixed(1)}" rx="3"/>`);
    const firstY = ly - ((lb.lines.length - 1) * 13) / 2 + 4;
    out.push(`<text class="me-elabel" x="${lx.toFixed(1)}" y="${firstY.toFixed(1)}" text-anchor="middle">`);
    lb.lines.forEach((l, idx) => out.push(`<tspan x="${lx.toFixed(1)}" dy="${idx === 0 ? 0 : 13}">${esc(l)}</tspan>`));
    out.push("</text>");
  }

  function toSVG(g) {
    layout(g);
    routeEdges(g);
    placeEdgeLabels(g);
    const b = graphBounds(g);
    const pad = 8;
    const vx = Math.floor(b.minX - pad), vy = Math.floor(b.minY - pad);
    const vw = Math.ceil(b.maxX - b.minX + pad * 2), vh = Math.ceil(b.maxY - b.minY + pad * 2);
    const out = [];
    out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${vw}" height="${vh}" viewBox="${vx} ${vy} ${vw} ${vh}" class="me-svg">`);
    out.push('<defs>' +
      '<marker id="me-arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="me-arrow"/></marker>' +
      '<marker id="me-arr-thick" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="me-arrow"/></marker>' +
      '</defs>');

    // subgraph boxes behind everything
    g.subgraphs.forEach((sg) => {
      if (!sg.box) return;
      out.push(`<rect class="me-sgbox" x="${sg.box.x}" y="${sg.box.y}" width="${sg.box.w}" height="${sg.box.h}" rx="8"/>`);
      if (sg.title) {
        out.push(`<text class="me-sgtitle" x="${sg.box.x + 10}" y="${sg.box.y + 15}">${esc(sg.title)}</text>`);
      }
    });

    // edges
    g.edges.forEach((e) => {
      if (!e._route) return;
      const cls = "me-edge me-" + e.style;
      const marker = e.arrow ? ` marker-end="url(#me-arr${e.style === "thick" ? "-thick" : ""})"` : "";
      out.push(`<path class="${cls}" d="${routePathD(e._route, 0, 0)}"${marker}/>`);
      if (e._label) emitEdgeLabel(out, e._label, 0, 0);
    });

    // nodes
    g.nodes.forEach((n) => {
      if (n.dummy) return;
      const { x, y, w, h, cx, cy } = n;
      if (n.shape === "diamond") {
        const pts = `${cx},${y} ${x + w},${cy} ${cx},${y + h} ${x},${cy}`;
        out.push(`<polygon class="me-node" points="${pts}"/>`);
      } else {
        const rx = n.shape === "stadium" ? h / 2 : (n.shape === "round" ? 12 : 3);
        out.push(`<rect class="me-node" x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"/>`);
      }
      const startY = cy - ((n.lines.length - 1) * 18) / 2 + 4.5;
      out.push(`<text class="me-ntext" x="${cx}" y="${startY.toFixed(1)}" text-anchor="middle">`);
      n.lines.forEach((l, idx) => {
        out.push(`<tspan x="${cx}" dy="${idx === 0 ? 0 : 18}">${esc(l)}</tspan>`);
      });
      out.push("</text>");
    });

    out.push("</svg>");
    return out.join("");
  }

  // ---------- stateDiagram-v2 ----------
  // Supported: transitions "A --> B : label", [*] start/end pseudo states,
  // composite states "state X { ... }" (recursive), state "desc" as id,
  // state id : desc, state id <<choice|fork|join>>, notes (single/multi-line),
  // direction LR|RL|TD|BT, %% comments. classDef/style/click are ignored.
  function isStateSrc(src) {
    return /^\s*stateDiagram(-v2)?\b/i.test(String(src || ""));
  }

  function parseState(src) {
    const lines = String(src || "").replace(/\r\n?/g, "\n").split("\n");
    const root = { dir: "TD", states: new Map(), edges: [] };
    const stack = [];
    let cur = root;
    let noteCtx = null;
    let seq = 0;

    const normDir = (d) => {
      d = String(d || "").toUpperCase();
      if (d === "TB") return "TD";
      return (d === "LR" || d === "RL" || d === "TD" || d === "BT") ? d : "TD";
    };
    const getState = (scope, name, shape) => {
      let st = scope.states.get(name);
      if (!st) {
        st = { id: name, label: name, shape: shape || "state", comp: null };
        scope.states.set(name, st);
      } else if (shape && st.shape === "state") {
        st.shape = shape;
      }
      return st;
    };
    const getPseudo = (scope, kind) => {
      const id = kind === "start" ? "__start" : "__end";
      let st = scope.states.get(id);
      if (!st) {
        st = { id, label: "", shape: kind, comp: null };
        scope.states.set(id, st);
      }
      return st;
    };
    const addNote = (scope, target, text, side) => {
      const id = "__note" + (++seq);
      const t = target ? scope.states.get(target) : null;
      scope.states.set(id, { id, label: text, shape: "note", comp: null, noteSide: side, noteTarget: t ? t.id : null });
      // no connector edge: mermaid places note boxes beside their target and
      // the depth override below keeps them on the target's row
    };

    for (const raw of lines) {
      const line = raw.trim();
      if (noteCtx) {
        if (/^end\s+note$/i.test(line)) {
          addNote(noteCtx.scope, noteCtx.target, noteCtx.lines.join("\n"), noteCtx.side);
          noteCtx = null;
        } else {
          noteCtx.lines.push(line);
        }
        continue;
      }
      if (!line || line.startsWith("%%")) continue;
      if (/^stateDiagram(-v2)?$/i.test(line)) continue;

      let m;
      if ((m = line.match(/^direction\s+(LR|RL|TB|TD|BT)$/i))) {
        cur.dir = normDir(m[1]);
        continue;
      }
      if ((m = line.match(/^note\s+(left of|right of|over)\s+([^:：]+?)(?:\s*[:：]\s*(.*))?$/i))) {
        const side = m[1].toLowerCase().startsWith("l") ? "left" : (m[1].toLowerCase().startsWith("r") ? "right" : "over");
        const target = m[2].split(",")[0].trim();
        const text = m[3] != null ? m[3].trim() : "";
        if (text) addNote(cur, target, text, side);
        else noteCtx = { scope: cur, target, lines: [], side };
        continue;
      }
      if (/^end\s+note$/i.test(line)) continue;
      if ((m = line.match(/^state\s+(?:"([^"]+)"\s+as\s+)?(.+?)\s*\{$/i))) {
        const st = getState(cur, m[2].trim());
        if (m[1]) st.label = m[1];
        if (!st.comp) st.comp = { dir: "TD", states: new Map(), edges: [] };
        stack.push(cur);
        cur = st.comp;
        continue;
      }
      if (line === "}") {
        cur = stack.pop() || root;
        continue;
      }
      if ((m = line.match(/^state\s+"([^"]+)"\s+as\s+(.+?)\s*$/i))) {
        getState(cur, m[2].trim()).label = m[1];
        continue;
      }
      if ((m = line.match(/^state\s+(.+?)\s+<<\s*(choice|fork|join)\s*>>\s*$/i))) {
        const st = getState(cur, m[1].trim());
        st.shape = m[2].toLowerCase() === "choice" ? "diamond" : "bar";
        continue;
      }
      if ((m = line.match(/^state\s+([^:：]+?)\s*[:：]\s*(.*)$/i))) {
        const st = getState(cur, m[1].trim());
        if (m[2].trim()) st.label = m[2].trim();
        continue;
      }
      if (/^(classDef|class|style|click|cssClass|linkStyle)\b/i.test(line)) continue;
      if (line === "--") continue;

      const arrow = line.indexOf("-->");
      if (arrow !== -1) {
        const left = line.slice(0, arrow).trim();
        let right = line.slice(arrow + 3).trim();
        let label = "";
        const c1 = right.indexOf(":"), c2 = right.indexOf("：");
        const colon = c1 === -1 ? c2 : (c2 === -1 ? c1 : Math.min(c1, c2));
        if (colon !== -1) { label = right.slice(colon + 1).trim(); right = right.slice(0, colon).trim(); }
        if (!left || !right) continue;
        const srcSt = left === "[*]" ? getPseudo(cur, "start") : getState(cur, left);
        const dstSt = right === "[*]" ? getPseudo(cur, "end") : getState(cur, right);
        cur.edges.push({ from: srcSt.id, to: dstSt.id, label, style: "solid", arrow: true });
        continue;
      }
      if ((m = line.match(/^([^:：]+?)\s*[:：]\s*(.+)$/))) {
        getState(cur, m[1].trim()).label = m[2].trim();
        continue;
      }
    }
    return root;
  }

  // DFS back-edge removal + longest path: cyclic state machines keep a
  // readable top-down flow (back edges are drawn as upward arrows).
  function stateDepthMap(g) {
    const ids = [...g.nodes.keys()];
    const adj = {};
    ids.forEach((id) => { adj[id] = []; });
    g.edges.forEach((e) => {
      if (e.from === e.to || !g.nodes.has(e.from) || !g.nodes.has(e.to)) return;
      adj[e.from].push(e.to);
    });
    const color = {};
    const back = new Set();
    const dfs = (v) => {
      color[v] = 1;
      for (const w of adj[v]) {
        if (color[w] === 1) back.add(v + "\u0000" + w);
        else if (!color[w]) dfs(w);
      }
      color[v] = 2;
    };
    ids.forEach((id) => { if (!color[id]) dfs(id); });
    const radj = {};
    ids.forEach((id) => { radj[id] = []; });
    g.edges.forEach((e) => {
      if (e.from === e.to || !g.nodes.has(e.from) || !g.nodes.has(e.to)) return;
      if (back.has(e.from + "\u0000" + e.to)) return;
      radj[e.to].push(e.from);
    });
    const depth = {}, state = {};
    const depthOf = (id) => {
      if (state[id]) return depth[id];
      state[id] = 1;
      let best = 0;
      for (const from of radj[id]) {
        if (state[from] === 1) continue;
        best = Math.max(best, depthOf(from) + 1);
      }
      state[id] = 2;
      depth[id] = best;
      return best;
    };
    ids.forEach((id) => depthOf(id));
    return depth;
  }

  const ST_COMP_PAD = 16, ST_COMP_TITLE = 26, ST_LABEL_MAX = 320;

  // greedy wrap for edge labels (CJK breaks per char, latin prefers spaces)
  function wrapLabel(text, maxW, fontSize) {
    const out = [];
    for (const para of String(text).split("\n")) {
      let cur = "";
      for (const ch of para) {
        if (cur && textWidth(cur + ch, fontSize) > maxW) {
          const sp = cur.lastIndexOf(" ");
          if (sp > 0 && ch.charCodeAt(0) < 0x2e80) {
            out.push(cur.slice(0, sp));
            cur = cur.slice(sp + 1) + ch;
          } else {
            out.push(cur);
            cur = ch;
          }
        } else {
          cur += ch;
        }
      }
      out.push(cur);
    }
    return out.length ? out : [""];
  }

  function overlapArea(a, b, pad) {
    const w = Math.min(a.x + a.w + pad, b.x + b.w + pad) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.h + pad, b.y + b.h + pad) - Math.max(a.y, b.y);
    return (w > 0 && h > 0) ? w * h : 0;
  }

  // Label placement: sample points along the routed curve, offset perpendicular
  // to the tangent, and score each candidate by overlap with nodes, earlier
  // labels and other edges' routes; the first zero-overlap spot wins, otherwise
  // the least-overlapping.
  function placeEdgeLabels(g) {
    const placed = [];
    const nodeRects = [...g.nodes.values()].filter((n) => !n.dummy).map((n) => ({ x: n.x, y: n.y, w: n.w, h: n.h }));
    const routePts = g.edges.map((e) => {
      if (!e._route) return null;
      const s = routeSamples(e._route);
      const out = [];
      for (let i = 2; i < s.pts.length; i += 3) out.push(s.pts[i]);
      return out;
    });
    g.edges.forEach((e, ei) => {
      e._label = null;
      if (!e.label || !e._route) return;
      const r = e._route;
      const samples = routeSamples(r);
      const lines = wrapLabel(e.label, ST_LABEL_MAX, 12);
      let lw = 0;
      for (const l of lines) lw = Math.max(lw, textWidth(l, 12));
      const lh = lines.length * 13;
      let best = null, bestScore = Infinity, rank = 0;
      for (const t of [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82, 0.12, 0.88, 0.06, 0.94]) {
        const pt = routeAt(samples, t);
        const tl = Math.hypot(pt.tx, pt.ty) || 1;
        const nx = -pt.ty / tl, ny = pt.tx / tl;
        for (const side of [1, -1]) {
          for (const extra of [0, 16, 36, 60, 90, 126]) {
            const cx = pt.x + nx * side * (lw / 2 + 8 + extra);
            const cy = pt.y + ny * side * (lh / 2 + 8 + extra);
            const rect = { x: cx - lw / 2 - 4, y: cy - lh / 2 - 2, w: lw + 8, h: lh + 4 };
            let score = rank * 0.02 + extra * 0.5;
            for (const nr of nodeRects) score += overlapArea(rect, nr, 2) * 4;
            for (const pr of placed) score += overlapArea(rect, pr, 2) * 4;
            for (let k = 0; k < routePts.length; k++) {
              if (k === ei || !routePts[k]) continue;
              for (const q of routePts[k]) {
                if (q.x > rect.x - 2 && q.x < rect.x + rect.w + 2 && q.y > rect.y - 2 && q.y < rect.y + rect.h + 2) score += 120;
              }
            }
            if (score < bestScore) { bestScore = score; best = { cx, cy, rect }; }
            rank++;
          }
          if (bestScore === 0) break;
        }
        if (bestScore === 0) break;
      }
      if (!best) {
        const pt = routeAt(samples, 0.5);
        best = { cx: pt.x, cy: pt.y, rect: { x: pt.x - lw / 2 - 4, y: pt.y - lh / 2 - 2, w: lw + 8, h: lh + 4 } };
      }
      placed.push(best.rect);
      e._label = { cx: best.cx, cy: best.cy, lines, lh, rect: best.rect };
    });
  }

  function graphBounds(g) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    g.nodes.forEach((n) => {
      minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + n.w); maxY = Math.max(maxY, n.y + n.h);
      if (n.shape === "comp" && n.inner) {
        const b = n.inner.bounds;
        const iox = n.x + ST_COMP_PAD - b.minX, ioy = n.y + ST_COMP_TITLE - b.minY;
        minX = Math.min(minX, iox + b.minX); minY = Math.min(minY, ioy + b.minY);
        maxX = Math.max(maxX, iox + b.maxX); maxY = Math.max(maxY, ioy + b.maxY);
      }
    });
    (g.subgraphs || []).forEach((sg) => {
      if (!sg.box) return;
      minX = Math.min(minX, sg.box.x); minY = Math.min(minY, sg.box.y);
      maxX = Math.max(maxX, sg.box.x + sg.box.w); maxY = Math.max(maxY, sg.box.y + sg.box.h);
    });
    g.edges.forEach((e) => {
      if (e._route) {
        routeSamples(e._route).pts.forEach((pt) => {
          minX = Math.min(minX, pt.x); maxX = Math.max(maxX, pt.x);
          minY = Math.min(minY, pt.y); maxY = Math.max(maxY, pt.y);
        });
      }
      if (e._label) {
        const r = e._label.rect;
        minX = Math.min(minX, r.x); maxX = Math.max(maxX, r.x + r.w);
        minY = Math.min(minY, r.y); maxY = Math.max(maxY, r.y + r.h);
      }
    });
    if (!isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    return { minX, minY, maxX, maxY };
  }

  function buildStateGraph(scope) {
    const nodes = new Map();
    scope.states.forEach((st) => {
      const n = { id: st.id, label: st.label, shape: st.shape, lines: [], w: 0, h: 0 };
      if (st.noteSide) n.noteSide = st.noteSide;
      if (st.comp) {
        const inner = buildStateGraph(st.comp);
        n.shape = "comp";
        n.inner = inner;
        const b = inner.bounds;
        n.fixed = {
          w: Math.max(Math.ceil(b.maxX - b.minX + ST_COMP_PAD * 2), 140),
          h: Math.ceil(b.maxY - b.minY + ST_COMP_TITLE + ST_COMP_PAD),
        };
      } else if (st.shape === "start" || st.shape === "end") {
        n.fixed = { w: 16, h: 16 };
      } else if (st.shape === "bar") {
        n.fixed = { w: 56, h: 8 };
      } else if (st.shape === "note") {
        const ls = labelLines(st.label);
        let tw = 0;
        for (const l of ls) tw = Math.max(tw, textWidth(l, 12));
        n.fixed = { w: Math.round(tw + 24), h: Math.round(ls.length * 16 + 16) };
      } else if (st.shape === "diamond") {
        n.fixed = { w: 28, h: 28 };
      }
      nodes.set(st.id, n);
    });
    const g = {
      dir: scope.dir || "TD",
      nodes,
      edges: scope.edges.map((e) => Object.assign({}, e)),
      subgraphs: [],
    };
    g.depthMap = stateDepthMap(g);
    // notes sit on their target's row (mermaid draws no connector)
    scope.states.forEach((st) => {
      if (st.shape === "note" && st.noteTarget && g.depthMap[st.noteTarget] !== undefined) {
        g.depthMap[st.id] = g.depthMap[st.noteTarget];
      }
    });
    layout(g);
    routeEdges(g);
    placeEdgeLabels(g);
    const bounds = graphBounds(g);
    return { g, bounds };
  }

  function emitStateGraph(out, g, ox, oy) {
    g.edges.forEach((e) => {
      if (!e._route) return;
      const cls = "me-edge me-" + e.style;
      const marker = e.arrow ? ' marker-end="url(#me-arr)"' : "";
      out.push(`<path class="${cls}" d="${routePathD(e._route, ox, oy)}"${marker}/>`);
      if (e._label) emitEdgeLabel(out, e._label, ox, oy);
    });
    g.nodes.forEach((n) => {
      if (n.dummy) return;
      const ax = n.x + ox, ay = n.y + oy, acx = n.cx + ox, acy = n.cy + oy;
      if (n.shape === "start") {
        out.push(`<circle class="me-pseudo" cx="${acx}" cy="${acy}" r="${n.w / 2}"/>`);
        return;
      }
      if (n.shape === "end") {
        out.push(`<circle class="me-pseudo-ring" cx="${acx}" cy="${acy}" r="${n.w / 2}"/>`);
        out.push(`<circle class="me-pseudo" cx="${acx}" cy="${acy}" r="${n.w / 4}"/>`);
        return;
      }
      if (n.shape === "bar") {
        out.push(`<rect class="me-node" x="${ax}" y="${ay}" width="${n.w}" height="${n.h}" rx="2"/>`);
        return;
      }
      if (n.shape === "diamond") {
        out.push(`<polygon class="me-node" points="${acx},${ay} ${ax + n.w},${acy} ${acx},${ay + n.h} ${ax},${acy}"/>`);
        return;
      }
      if (n.shape === "note") {
        out.push(`<rect class="me-note" x="${ax}" y="${ay}" width="${n.w}" height="${n.h}" rx="3"/>`);
        out.push(`<text class="me-note-text" x="${ax + 12}" y="${(ay + 14).toFixed(1)}">`);
        n.lines.forEach((l, idx) => out.push(`<tspan x="${ax + 12}" dy="${idx === 0 ? 0 : 16}">${esc(l)}</tspan>`));
        out.push("</text>");
        return;
      }
      if (n.shape === "comp") {
        out.push(`<rect class="me-comp" x="${ax}" y="${ay}" width="${n.w}" height="${n.h}" rx="8"/>`);
        if (n.label) out.push(`<text class="me-sgtitle" x="${ax + 12}" y="${ay + 17}">${esc(n.label)}</text>`);
        const b = n.inner.bounds;
        emitStateGraph(out, n.inner.g, ax + ST_COMP_PAD - b.minX, ay + ST_COMP_TITLE - b.minY);
        return;
      }
      out.push(`<rect class="me-node" x="${ax}" y="${ay}" width="${n.w}" height="${n.h}" rx="8"/>`);
      const startY = acy - ((n.lines.length - 1) * 18) / 2 + 4.5;
      out.push(`<text class="me-ntext" x="${acx}" y="${startY.toFixed(1)}" text-anchor="middle">`);
      n.lines.forEach((l, idx) => out.push(`<tspan x="${acx}" dy="${idx === 0 ? 0 : 18}">${esc(l)}</tspan>`));
      out.push("</text>");
    });
  }

  function toSVGState(root) {
    const built = buildStateGraph(root);
    const b = built.bounds;
    const pad = 8;
    const vx = Math.floor(b.minX - pad), vy = Math.floor(b.minY - pad);
    const vw = Math.ceil(b.maxX - b.minX + pad * 2), vh = Math.ceil(b.maxY - b.minY + pad * 2);
    const out = [];
    out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${vw}" height="${vh}" viewBox="${vx} ${vy} ${vw} ${vh}" class="me-svg me-state">`);
    out.push('<defs>' +
      '<marker id="me-arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="me-arrow"/></marker>' +
      '</defs>');
    emitStateGraph(out, built.g, 0, 0);
    out.push("</svg>");
    return out.join("");
  }

  function render(src) {
    if (!supported(src)) return null;
    if (isStateSrc(src)) {
      try {
        const root = parseState(src);
        if (!root || !root.states.size) return null;
        return toSVGState(root);
      } catch (e) {
        return null;
      }
    }
    const g = parse(src);
    if (!g || !g.nodes.size) return null;
    try {
      return toSVG(g);
    } catch (e) {
      return null;
    }
  }

  global.MermaidMini = { render, supported, parse, parseState };
})(window);
