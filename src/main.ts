// UI shell for the slitherlink engine in ./slitherlink. The engine is pure;
// this file owns the SVG board (clickable edges, clue numbers, vertex dots),
// the one-deduction Hint, and the animated Solve that draws the loop.

import {
  UNKNOWN,
  LINE,
  CROSS,
  geom,
  propagate,
  solve,
  orderLoopEdges,
  isSolved,
  type EdgeState,
  type Puzzle,
  type Geom,
} from './slitherlink';
import { PUZZLES } from './puzzles';

const boardEl = document.getElementById('board') as HTMLDivElement;
const statusEl = document.getElementById('status') as HTMLSpanElement;
const puzzleEl = document.getElementById('puzzle') as HTMLSelectElement;
const hintBtn = document.getElementById('hint') as HTMLButtonElement;
const solveBtn = document.getElementById('solve') as HTMLButtonElement;
const clearBtn = document.getElementById('clear') as HTMLButtonElement;

const SVG_NS = 'http://www.w3.org/2000/svg';
const S = 46; // cell size in px
const PAD = 22;

PUZZLES.forEach((p, i) => {
  const opt = document.createElement('option');
  opt.value = String(i);
  opt.textContent = p.name;
  puzzleEl.appendChild(opt);
});

let puzzle: Puzzle = PUZZLES[0].puzzle;
let g: Geom = geom(puzzle);
let state: EdgeState[] = [];
let animating = false;

// Per-render lookup tables, rebuilt when the puzzle changes.
let edgeEls: SVGLineElement[] = [];
let crossEls: SVGGElement[] = [];
let clueEls: (SVGTextElement | null)[] = [];
let svg: SVGSVGElement;

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

/** Vertex id -> pixel coordinates. */
function vtxXY(vtx: number): [number, number] {
  const c = vtx % (puzzle.cols + 1);
  const r = Math.floor(vtx / (puzzle.cols + 1));
  return [PAD + c * S, PAD + r * S];
}

function load(i: number) {
  puzzle = PUZZLES[i].puzzle;
  g = geom(puzzle);
  state = new Array(g.edgeCount).fill(UNKNOWN);
  buildBoard();
  setStatus('');
  paint();
}

function setStatus(text: string, cls = '') {
  statusEl.textContent = text;
  statusEl.className = cls;
}

function buildBoard() {
  boardEl.innerHTML = '';
  const w = puzzle.cols * S + 2 * PAD;
  const h = puzzle.rows * S + 2 * PAD;
  svg = svgEl('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}` });

  // Clue numbers (behind the edges).
  clueEls = [];
  for (let r = 0; r < puzzle.rows; r++) {
    for (let c = 0; c < puzzle.cols; c++) {
      const clue = puzzle.clues[r][c];
      if (clue == null) {
        clueEls[r * puzzle.cols + c] = null;
        continue;
      }
      const t = svgEl('text', {
        x: PAD + c * S + S / 2,
        y: PAD + r * S + S / 2,
        class: 'clue',
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
      });
      t.textContent = String(clue);
      svg.appendChild(t);
      clueEls[r * puzzle.cols + c] = t;
    }
  }

  // Edges: a fat invisible hit target under a thin visible line, plus a cross.
  edgeEls = [];
  crossEls = [];
  for (let e = 0; e < g.edgeCount; e++) {
    const [a, b] = g.endpoints[e];
    const [x1, y1] = vtxXY(a);
    const [x2, y2] = vtxXY(b);

    const hit = svgEl('line', { x1, y1, x2, y2, class: 'hit' });
    hit.addEventListener('click', () => cycleEdge(e));
    svg.appendChild(hit);

    const line = svgEl('line', { x1, y1, x2, y2, class: 'edge' });
    svg.appendChild(line);
    edgeEls[e] = line;

    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const cross = svgEl('g', { class: 'cross' });
    cross.appendChild(svgEl('line', { x1: mx - 4, y1: my - 4, x2: mx + 4, y2: my + 4 }));
    cross.appendChild(svgEl('line', { x1: mx - 4, y1: my + 4, x2: mx + 4, y2: my - 4 }));
    svg.appendChild(cross);
    crossEls[e] = cross;
  }

  // Vertex dots on top.
  for (let v = 0; v < g.vertexCount; v++) {
    const [x, y] = vtxXY(v);
    svg.appendChild(svgEl('circle', { cx: x, cy: y, r: 2, class: 'dot' }));
  }

  boardEl.appendChild(svg);
}

function cycleEdge(e: number) {
  if (animating) return;
  state[e] = state[e] === UNKNOWN ? LINE : state[e] === LINE ? CROSS : UNKNOWN;
  clearHints();
  paint();
  checkWin();
}

function clearHints() {
  for (const el of edgeEls) el.classList.remove('hint');
}

/** Repaint edge/cross/clue classes from `state`. */
function paint() {
  for (let e = 0; e < g.edgeCount; e++) {
    edgeEls[e].classList.toggle('on', state[e] === LINE);
    crossEls[e].classList.toggle('show', state[e] === CROSS);
  }
  for (let r = 0; r < puzzle.rows; r++) {
    for (let c = 0; c < puzzle.cols; c++) {
      const el = clueEls[r * puzzle.cols + c];
      if (!el) continue;
      const clue = puzzle.clues[r][c]!;
      let line = 0;
      for (const edge of g.cellEdges[r * puzzle.cols + c]) if (state[edge] === LINE) line++;
      el.classList.toggle('met', line === clue);
      el.classList.toggle('over', line > clue);
    }
  }
}

function checkWin() {
  if (isSolved(state, g, puzzle)) {
    setStatus('Solved — one clean loop ✔', 'win');
    svg.classList.add('won');
    return true;
  }
  svg.classList.remove('won');
  return false;
}

// ---- Hint: one guess-free deduction from the clues -------------------------
//
// Propagate from an empty board (pure logic from the clues, independent of any
// marks the player has made) and reveal the first forced edge they haven't yet
// placed correctly. If logic alone is exhausted, fall back to one edge of the
// unique solution.

function hint() {
  if (animating) return;
  clearHints();

  const forced: EdgeState[] = new Array(g.edgeCount).fill(UNKNOWN);
  propagate(forced, g, puzzle);
  let target = -1;
  for (let e = 0; e < g.edgeCount; e++) {
    if (forced[e] !== UNKNOWN && state[e] !== forced[e]) {
      target = e;
      state[e] = forced[e];
      break;
    }
  }

  let logical = true;
  if (target === -1) {
    // No purely-forced edge is missing — dip into the unique solution.
    const sol = solve(puzzle);
    if (sol) {
      for (let e = 0; e < g.edgeCount; e++) {
        if (state[e] !== sol[e]) {
          target = e;
          state[e] = sol[e];
          logical = false;
          break;
        }
      }
    }
  }

  paint();
  if (target === -1) {
    checkWin() || setStatus('Nothing left to deduce.');
    return;
  }
  edgeEls[target].classList.add('hint');
  const kind = state[target] === LINE ? 'a line' : 'no line';
  setStatus(logical ? `Forced: ${kind} here (guess-free).` : `Revealed: ${kind} here.`);
  checkWin();
}

// ---- Solve: draw the unique loop -------------------------------------------

function runSolve() {
  if (animating) return;
  clearHints();
  const sol = solve(puzzle);
  if (!sol) {
    setStatus('No solution.', 'bad');
    return;
  }
  const order = orderLoopEdges(sol, g);
  // Reset to a clean slate, then cross every non-loop edge and draw the loop in
  // order so it visibly closes.
  state = sol.map((s) => (s === LINE ? UNKNOWN : s));
  paint();
  animating = true;
  setStatus('Solving…');
  let i = 0;
  const step = () => {
    if (i >= order.length) {
      animating = false;
      paint();
      checkWin();
      return;
    }
    state[order[i]] = LINE;
    edgeEls[order[i]].classList.add('on');
    i++;
    setTimeout(step, 26);
  };
  step();
}

puzzleEl.addEventListener('change', () => load(Number(puzzleEl.value)));
hintBtn.addEventListener('click', hint);
solveBtn.addEventListener('click', runSolve);
clearBtn.addEventListener('click', () => {
  if (animating) return;
  state = new Array(g.edgeCount).fill(UNKNOWN);
  clearHints();
  setStatus('');
  svg.classList.remove('won');
  paint();
});

load(0);
