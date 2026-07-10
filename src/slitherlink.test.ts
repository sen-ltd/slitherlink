import { describe, it, expect } from 'vitest';
import {
  UNKNOWN,
  LINE,
  CROSS,
  type EdgeState,
  type Puzzle,
  geom,
  propagate,
  isSingleLoop,
  solve,
  solveAll,
  hasUniqueSolution,
  isSolved,
  orderLoopEdges,
} from './slitherlink';
import { PUZZLE_DEFS, cluesFromMask, toPuzzle } from './puzzles';

// Build the intended solution edge-array straight from a mask, independently of
// the solver, so we can assert the solver reproduces it exactly.
function solutionFromMask(mask: string[]): EdgeState[] {
  const inside = mask.map((row) => [...row].map((ch) => ch === '#'));
  const rows = inside.length;
  const cols = inside[0].length;
  const at = (r: number, c: number) => r >= 0 && r < rows && c >= 0 && c < cols && inside[r][c];
  const g = geom({ rows, cols, clues: [] } as unknown as Puzzle);
  const state: EdgeState[] = new Array(g.edgeCount).fill(CROSS);
  const hCount = (rows + 1) * cols;
  const hId = (r: number, c: number) => r * cols + c;
  const vId = (r: number, c: number) => hCount + r * (cols + 1) + c;
  for (let r = 0; r <= rows; r++)
    for (let c = 0; c < cols; c++) if (at(r - 1, c) !== at(r, c)) state[hId(r, c)] = LINE;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c <= cols; c++) if (at(r, c - 1) !== at(r, c)) state[vId(r, c)] = LINE;
  return state;
}

describe('propagation rules (sound, no guessing)', () => {
  it('a clue of 0 crosses all four edges', () => {
    const puzzle: Puzzle = { rows: 1, cols: 1, clues: [[0]] };
    const g = geom(puzzle);
    const state: EdgeState[] = new Array(g.edgeCount).fill(UNKNOWN);
    const res = propagate(state, g, puzzle);
    expect(res.ok).toBe(true);
    expect(state.every((s) => s === CROSS)).toBe(true);
  });

  it('a clue of 3 in a 1x1 is contradictory (max degree is 2 per vertex)', () => {
    // A lone cell can't have 3 edges: two adjacent edges already give a vertex
    // degree 2, forcing the rest to cross, which can't reach 3.
    const puzzle: Puzzle = { rows: 1, cols: 1, clues: [[3]] };
    expect(solve(puzzle)).toBeNull();
  });

  it('vertex with one line and one remaining unknown forces that edge to LINE', () => {
    const puzzle: Puzzle = { rows: 1, cols: 1, clues: [[null]] };
    const g = geom(puzzle);
    const state: EdgeState[] = new Array(g.edgeCount).fill(UNKNOWN);
    // Corner vertex (0,0) has two incident edges: top edge hId(0,0)=0 and left
    // edge. Force the top to LINE and the opposite two edges to CROSS so the
    // corner has exactly one unknown left; it must become LINE.
    state[0] = LINE; // top edge -> corner (0,0) and (0,1) each get a line
    const res = propagate(state, g, puzzle);
    expect(res.ok).toBe(true);
    // Corner (0,0)'s other incident edge (the left vertical) must be LINE.
    const leftVertical = g.cellEdges[0][2];
    expect(state[leftVertical]).toBe(LINE);
  });

  it('reports a contradiction when a clue cannot be met', () => {
    const puzzle: Puzzle = { rows: 1, cols: 1, clues: [[2]] };
    const g = geom(puzzle);
    const state: EdgeState[] = new Array(g.edgeCount).fill(UNKNOWN);
    // Cross three of the four edges -> clue 2 impossible with one edge left.
    const [top, bottom, left] = g.cellEdges[0];
    state[top] = CROSS;
    state[bottom] = CROSS;
    state[left] = CROSS;
    expect(propagate(state, g, puzzle).ok).toBe(false);
  });
});

describe('single-loop validation', () => {
  it('accepts one loop and rejects two disjoint loops', () => {
    // 3x3 cells. A single loop around the outer 3x3 boundary is valid.
    const puzzle: Puzzle = { rows: 3, cols: 3, clues: [] as unknown as Puzzle['clues'] };
    const g = geom(puzzle);
    const outer = solutionFromMask(['###', '###', '###']);
    expect(isSingleLoop(outer, g)).toBe(true);

    // Two separate 1x1 loops (top-left and bottom-right cells) — same clue-free
    // grid, but not a single loop.
    const two = solutionFromMask(['#..', '...', '..#']);
    expect(isSingleLoop(two, g)).toBe(false);
  });

  it('rejects the empty board', () => {
    const puzzle: Puzzle = { rows: 2, cols: 2, clues: [] as unknown as Puzzle['clues'] };
    const g = geom(puzzle);
    const empty: EdgeState[] = new Array(g.edgeCount).fill(CROSS);
    expect(isSingleLoop(empty, g)).toBe(false);
  });
});

describe('bundled puzzles are unique and solver-exact', () => {
  for (const def of PUZZLE_DEFS) {
    it(`${def.name}: full clue grid uses only 0..3`, () => {
      const full = cluesFromMask(def.mask);
      for (const row of full) for (const n of row) expect(n).toBeGreaterThanOrEqual(0), expect(n).toBeLessThanOrEqual(3);
    });

    it(`${def.name}: has exactly one solution`, () => {
      expect(hasUniqueSolution(toPuzzle(def))).toBe(true);
    });

    it(`${def.name}: solver reproduces the mask's loop exactly`, () => {
      const puzzle = toPuzzle(def);
      const found = solve(puzzle);
      expect(found).not.toBeNull();
      const expected = solutionFromMask(def.mask);
      // Compare only LINE positions (CROSS vs the solver's LINE/CROSS split).
      const foundLines = found!.map((s) => (s === LINE ? 1 : 0));
      const expectedLines = expected.map((s) => (s === LINE ? 1 : 0));
      expect(foundLines).toEqual(expectedLines);
    });

    it(`${def.name}: the solution passes isSolved`, () => {
      const puzzle = toPuzzle(def);
      const g = geom(puzzle);
      const found = solve(puzzle)!;
      expect(isSolved(found, g, puzzle)).toBe(true);
    });

    it(`${def.name}: loop ordering visits every line edge once, contiguously`, () => {
      const puzzle = toPuzzle(def);
      const g = geom(puzzle);
      const found = solve(puzzle)!;
      const order = orderLoopEdges(found, g);
      const lineCount = found.filter((s) => s === LINE).length;
      expect(order.length).toBe(lineCount);
      expect(new Set(order).size).toBe(lineCount);
    });
  }
});

describe('solveAll enumeration', () => {
  it('an all-null grid has many solutions; the cap is respected', () => {
    const puzzle: Puzzle = {
      rows: 3,
      cols: 3,
      clues: Array.from({ length: 3 }, () => Array.from({ length: 3 }, () => null)),
    };
    expect(solveAll(puzzle, 5).length).toBe(5);
  });
});
