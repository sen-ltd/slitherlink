// Slitherlink engine: edge geometry, a sound local-propagation layer, and a
// backtracking solver that proves a puzzle's solution is unique.
//
// Board model. A puzzle is an R×C grid of *cells*, some carrying a clue 0..3.
// The player draws segments on the *edges* of the lattice to make one single
// closed loop. A clue counts how many of that cell's four edges are on the
// loop. There are (R+1)×C horizontal edges and R×(C+1) vertical edges; every
// lattice vertex must end with loop-degree 0 or 2, and all drawn segments must
// form exactly one cycle.
//
// The whole file is pure — no DOM, no globals. The UI in ./main drives it.

export const UNKNOWN = 0;
export const LINE = 1;
export const CROSS = 2;
export type EdgeState = typeof UNKNOWN | typeof LINE | typeof CROSS;

export interface Puzzle {
  rows: number;
  cols: number;
  /** clues[r][c] is 0..3 or null (no clue). */
  clues: (number | null)[][];
}

// ---- Geometry -------------------------------------------------------------
//
// Edge ids are a single flat range: horizontal edges first, then vertical.
//   hId(r,c) = r*cols + c            0<=r<=rows, 0<=c<cols
//   vId(r,c) = hCount + r*(cols+1)+c 0<=r<rows, 0<=c<=cols
// Vertex ids: vtx(r,c) = r*(cols+1)+c, 0<=r<=rows, 0<=c<=cols.

export interface Geom {
  rows: number;
  cols: number;
  edgeCount: number;
  vertexCount: number;
  hCount: number;
  /** cellEdges[r*cols+c] = [top, bottom, left, right] edge ids. */
  cellEdges: number[][];
  /** vertexEdges[vtx] = incident edge ids (2, 3 or 4 of them). */
  vertexEdges: number[][];
  /** endpoints[edge] = [vtxA, vtxB]. */
  endpoints: [number, number][];
}

export function geom(puzzle: Puzzle): Geom {
  const { rows, cols } = puzzle;
  const hCount = (rows + 1) * cols;
  const vCount = rows * (cols + 1);
  const edgeCount = hCount + vCount;
  const hId = (r: number, c: number) => r * cols + c;
  const vId = (r: number, c: number) => hCount + r * (cols + 1) + c;
  const vtx = (r: number, c: number) => r * (cols + 1) + c;

  const cellEdges: number[][] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      cellEdges[r * cols + c] = [
        hId(r, c), // top
        hId(r + 1, c), // bottom
        vId(r, c), // left
        vId(r, c + 1), // right
      ];
    }
  }

  const endpoints: [number, number][] = new Array(edgeCount);
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c < cols; c++) {
      endpoints[hId(r, c)] = [vtx(r, c), vtx(r, c + 1)];
    }
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c <= cols; c++) {
      endpoints[vId(r, c)] = [vtx(r, c), vtx(r + 1, c)];
    }
  }

  const vertexEdges: number[][] = [];
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c <= cols; c++) {
      const inc: number[] = [];
      if (c > 0) inc.push(hId(r, c - 1)); // left
      if (c < cols) inc.push(hId(r, c)); // right
      if (r > 0) inc.push(vId(r - 1, c)); // up
      if (r < rows) inc.push(vId(r, c)); // down
      vertexEdges[vtx(r, c)] = inc;
    }
  }

  const vertexCount = (rows + 1) * (cols + 1);
  return { rows, cols, edgeCount, vertexCount, hCount, cellEdges, vertexEdges, endpoints };
}

// ---- Propagation ----------------------------------------------------------
//
// The sound local rules. Each is a strict logical implication — nothing here
// ever guesses. propagate() applies them to a fixpoint, recording the order in
// which edges were forced (so the UI can replay deductions), and reports a
// contradiction the moment one appears.

export interface PropResult {
  ok: boolean;
  /** edge ids newly determined, in the order they were forced. */
  forced: number[];
}

/**
 * Apply the clue and vertex rules to `state` in place until nothing changes.
 * `state` is a mutable EdgeState[] of length geom.edgeCount.
 */
export function propagate(state: EdgeState[], g: Geom, puzzle: Puzzle): PropResult {
  const forced: number[] = [];
  const set = (edge: number, val: EdgeState): boolean => {
    // returns false on contradiction
    if (state[edge] === val) return true;
    if (state[edge] !== UNKNOWN) return false; // conflicting fixed value
    state[edge] = val;
    forced.push(edge);
    return true;
  };

  let changed = true;
  while (changed) {
    changed = false;
    const before = forced.length;

    // Clue rule: for a clued cell, count LINE and UNKNOWN among its 4 edges.
    for (let r = 0; r < puzzle.rows; r++) {
      for (let c = 0; c < puzzle.cols; c++) {
        const clue = puzzle.clues[r][c];
        if (clue == null) continue;
        const edges = g.cellEdges[r * puzzle.cols + c];
        let line = 0;
        let unknown = 0;
        for (const e of edges) {
          if (state[e] === LINE) line++;
          else if (state[e] === UNKNOWN) unknown++;
        }
        if (line > clue) return { ok: false, forced };
        if (line + unknown < clue) return { ok: false, forced };
        if (unknown > 0 && line === clue) {
          for (const e of edges) if (state[e] === UNKNOWN && !set(e, CROSS)) return { ok: false, forced };
        } else if (unknown > 0 && line + unknown === clue) {
          for (const e of edges) if (state[e] === UNKNOWN && !set(e, LINE)) return { ok: false, forced };
        }
      }
    }

    // Vertex rule: loop-degree of every vertex must finish at 0 or 2.
    for (const inc of g.vertexEdges) {
      let line = 0;
      let unknown = 0;
      let unknownEdge = -1;
      for (const e of inc) {
        if (state[e] === LINE) line++;
        else if (state[e] === UNKNOWN) {
          unknown++;
          unknownEdge = e;
        }
      }
      if (line > 2) return { ok: false, forced };
      if (line === 2 && unknown > 0) {
        for (const e of inc) if (state[e] === UNKNOWN && !set(e, CROSS)) return { ok: false, forced };
      } else if (line === 1 && unknown === 0) {
        return { ok: false, forced }; // dangling end can never close
      } else if (line === 1 && unknown === 1) {
        if (!set(unknownEdge, LINE)) return { ok: false, forced }; // must reach degree 2
      } else if (line === 0 && unknown === 1) {
        if (!set(unknownEdge, CROSS)) return { ok: false, forced }; // one edge alone can't make degree 2
      }
    }

    if (forced.length > before) changed = true;
  }
  return { ok: true, forced };
}

// ---- Loop validation ------------------------------------------------------

/**
 * Given a fully-decided state (no UNKNOWN), return true iff the LINE edges form
 * exactly one non-empty closed loop. Assumes every vertex already has loop
 * degree 0 or 2 (the solver guarantees this before calling).
 */
export function isSingleLoop(state: EdgeState[], g: Geom): boolean {
  const lineEdges: number[] = [];
  for (let e = 0; e < g.edgeCount; e++) if (state[e] === LINE) lineEdges.push(e);
  if (lineEdges.length === 0) return false;

  // adjacency: vertex -> [(edge, otherVertex)]
  const adj = new Map<number, [number, number][]>();
  for (const e of lineEdges) {
    const [a, b] = g.endpoints[e];
    (adj.get(a) ?? adj.set(a, []).get(a)!).push([e, b]);
    (adj.get(b) ?? adj.set(b, []).get(b)!).push([e, a]);
  }

  // Walk the cycle starting from lineEdges[0].
  const startEdge = lineEdges[0];
  const [startVtx, secondVtx] = g.endpoints[startEdge];
  let prevEdge = startEdge;
  let cur = secondVtx;
  let visited = 1;
  while (cur !== startVtx) {
    const options = adj.get(cur);
    if (!options || options.length !== 2) return false;
    const next = options[0][0] === prevEdge ? options[1] : options[0];
    prevEdge = next[0];
    cur = next[1];
    visited++;
    if (visited > lineEdges.length) return false; // safety
  }
  return visited === lineEdges.length;
}

// ---- Backtracking solver --------------------------------------------------

/**
 * True iff the current LINE edges already contain a closed cycle. Since every
 * vertex has loop-degree ≤ 2 (propagation guarantees it), the LINE graph is a
 * disjoint union of paths and cycles, so a union-find back-edge means a cycle
 * has closed. A closed cycle can never grow (its vertices are saturated), so if
 * it isn't already the whole solution the branch is dead — this is the single
 * biggest pruning win on sparse boards.
 */
function hasLineCycle(state: EdgeState[], g: Geom): boolean {
  const parent = new Int32Array(g.vertexCount);
  for (let i = 0; i < g.vertexCount; i++) parent[i] = i;
  const find = (x: number): number => {
    while (parent[x] !== x) parent[x] = parent[parent[x]], (x = parent[x]);
    return x;
  };
  for (let e = 0; e < g.edgeCount; e++) {
    if (state[e] !== LINE) continue;
    const [a, b] = g.endpoints[e];
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return true;
    parent[ra] = rb;
  }
  return false;
}

/** Replace every remaining UNKNOWN with CROSS (used when accepting a solution). */
function crossUnknowns(state: EdgeState[]): EdgeState[] {
  const out = state.slice();
  for (let e = 0; e < out.length; e++) if (out[e] === UNKNOWN) out[e] = CROSS;
  return out;
}

/** Pick the most-constrained unknown edge, or -1 if none remain. */
function chooseEdge(state: EdgeState[], g: Geom): number {
  // Prefer an unknown edge touching a vertex that already has one LINE — the
  // loop is committed to continue there, so branching resolves fast.
  for (const inc of g.vertexEdges) {
    let line = 0;
    let unknownEdge = -1;
    for (const e of inc) {
      if (state[e] === LINE) line++;
      else if (state[e] === UNKNOWN) unknownEdge = e;
    }
    if (line === 1 && unknownEdge !== -1) return unknownEdge;
  }
  for (let e = 0; e < g.edgeCount; e++) if (state[e] === UNKNOWN) return e;
  return -1;
}

/**
 * Enumerate solutions, stopping after `limit`. Returns each solution as a fully
 * decided EdgeState[] (only LINE/CROSS). Backtracking guesses an edge, both
 * branches are pruned by propagate(), and a complete assignment is accepted
 * only if its LINE edges form a single loop.
 */
export function solveAll(puzzle: Puzzle, limit = Infinity): EdgeState[][] {
  const g = geom(puzzle);
  const solutions: EdgeState[][] = [];

  const search = (state: EdgeState[]): void => {
    if (solutions.length >= limit) return;
    const res = propagate(state, g, puzzle);
    if (!res.ok) return;

    // A complete, valid single loop — accept it and stop descending. Remaining
    // unknowns (only ever at unclued, off-loop vertices) are simply crossed.
    if (isSolved(state, g, puzzle)) {
      solutions.push(crossUnknowns(state));
      return;
    }
    // A loop closed but the board isn't solved: it can only be a dead end.
    if (hasLineCycle(state, g)) return;

    const edge = chooseEdge(state, g);
    if (edge === -1) return; // fully decided but not a valid single loop

    for (const val of [LINE, CROSS] as EdgeState[]) {
      if (solutions.length >= limit) return;
      const next = state.slice();
      next[edge] = val;
      search(next);
    }
  };

  const start: EdgeState[] = new Array(g.edgeCount).fill(UNKNOWN);
  search(start);
  return solutions;
}

/** The unique solution, or null if there is none. Ignores multiplicity. */
export function solve(puzzle: Puzzle): EdgeState[] | null {
  const sols = solveAll(puzzle, 1);
  return sols.length ? sols[0] : null;
}

/** True iff the puzzle has exactly one solution. */
export function hasUniqueSolution(puzzle: Puzzle): boolean {
  return solveAll(puzzle, 2).length === 1;
}

// ---- Loop ordering (for the draw-in animation) ----------------------------

/** Order a solution's LINE edges by walking the loop, for progressive reveal. */
export function orderLoopEdges(solution: EdgeState[], g: Geom): number[] {
  const lineEdges: number[] = [];
  for (let e = 0; e < g.edgeCount; e++) if (solution[e] === LINE) lineEdges.push(e);
  if (lineEdges.length === 0) return [];

  const adj = new Map<number, [number, number][]>();
  for (const e of lineEdges) {
    const [a, b] = g.endpoints[e];
    (adj.get(a) ?? adj.set(a, []).get(a)!).push([e, b]);
    (adj.get(b) ?? adj.set(b, []).get(b)!).push([e, a]);
  }

  const order: number[] = [];
  const startEdge = lineEdges[0];
  const [startVtx, secondVtx] = g.endpoints[startEdge];
  order.push(startEdge);
  let prevEdge = startEdge;
  let cur = secondVtx;
  while (cur !== startVtx && order.length < lineEdges.length) {
    const options = adj.get(cur)!;
    const next = options[0][0] === prevEdge ? options[1] : options[0];
    order.push(next[0]);
    prevEdge = next[0];
    cur = next[1];
  }
  return order;
}

// ---- Player-state helpers -------------------------------------------------

/** True once the player's LINE edges match a valid single-loop solution. */
export function isSolved(state: EdgeState[], g: Geom, puzzle: Puzzle): boolean {
  // Every clue must be exactly met.
  for (let r = 0; r < puzzle.rows; r++) {
    for (let c = 0; c < puzzle.cols; c++) {
      const clue = puzzle.clues[r][c];
      if (clue == null) continue;
      let line = 0;
      for (const e of g.cellEdges[r * puzzle.cols + c]) if (state[e] === LINE) line++;
      if (line !== clue) return false;
    }
  }
  // Every vertex degree 0 or 2.
  for (const inc of g.vertexEdges) {
    let line = 0;
    for (const e of inc) if (state[e] === LINE) line++;
    if (line !== 0 && line !== 2) return false;
  }
  return isSingleLoop(state, g);
}
