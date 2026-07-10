// Bundled puzzles. Each is authored as a *region mask* — a simply-connected
// blob of '#' cells. The blob's boundary is, by construction, a single closed
// loop, and each cell's clue is just how many of its four edges lie on that
// boundary. So the mask is the single source of truth: the intended solution
// and the clues can never drift apart, and the test suite additionally proves
// every bundled puzzle's solution is *unique*.
//
// To leave real deductions for the player, clues equal to 2 (the least
// constraining value) are blanked out. The uniqueness proof runs against the
// blanked grid, so if blanking ever created ambiguity a test would fail.

import { hasUniqueSolution, type Puzzle } from './slitherlink';

export interface PuzzleDef {
  name: string;
  /** rows of '#' (inside) and '.' (outside); all rows equal length. */
  mask: string[];
}

export const PUZZLE_DEFS: PuzzleDef[] = [
  {
    name: 'Diamond',
    mask: [
      '...#...',
      '..###..',
      '.#####.',
      '#######',
      '.#####.',
      '..###..',
      '...#...',
    ],
  },
  {
    name: 'Plus',
    mask: [
      '..###..',
      '..###..',
      '#######',
      '#######',
      '#######',
      '..###..',
      '..###..',
    ],
  },
  {
    name: 'Heart',
    mask: [
      '.##.##.',
      '#######',
      '#######',
      '#######',
      '.#####.',
      '..###..',
      '...#...',
    ],
  },
  {
    name: 'Letter S',
    mask: [
      '######',
      '#.....',
      '#.....',
      '######',
      '.....#',
      '.....#',
      '######',
    ],
  },
  {
    name: 'Arrow',
    mask: [
      '...#...',
      '..##...',
      '.###...',
      '#######',
      '.###...',
      '..##...',
      '...#...',
    ],
  },
];

/** Parse a mask into a boolean inside-grid. */
function parseMask(mask: string[]): boolean[][] {
  return mask.map((row) => [...row].map((ch) => ch === '#'));
}

/**
 * Derive the full clue grid from an inside-mask. An edge is on the loop iff it
 * separates an inside cell from an outside one (cells off the grid count as
 * outside), and a clue is the number of the cell's four edges that qualify.
 */
export function cluesFromMask(mask: string[]): number[][] {
  const inside = parseMask(mask);
  const rows = inside.length;
  const cols = inside[0].length;
  const at = (r: number, c: number) => r >= 0 && r < rows && c >= 0 && c < cols && inside[r][c];

  const clues: number[][] = [];
  for (let r = 0; r < rows; r++) {
    clues[r] = [];
    for (let c = 0; c < cols; c++) {
      const me = at(r, c);
      let n = 0;
      if (me !== at(r - 1, c)) n++; // top
      if (me !== at(r + 1, c)) n++; // bottom
      if (me !== at(r, c - 1)) n++; // left
      if (me !== at(r, c + 1)) n++; // right
      clues[r][c] = n;
    }
  }
  return clues;
}

/**
 * Build the playable puzzle. The fully-clued grid is unique by construction, so
 * we greedily blank the least-constraining clues (the 2s, in reading order),
 * keeping a blank only while the solution stays unique. Because every remaining
 * clue is still satisfied by the mask's loop, the unique solution never drifts
 * away from the intended picture — it only becomes harder to find.
 *
 * `keepTwos` short-circuits the blanking and returns the fully-clued grid; the
 * test suite uses it to assert the base grid is unique.
 */
export function toPuzzle(def: PuzzleDef, keepTwos = false): Puzzle {
  const full = cluesFromMask(def.mask);
  const rows = full.length;
  const cols = full[0].length;
  const clues: (number | null)[][] = full.map((row) => row.slice());
  const puzzle: Puzzle = { rows, cols, clues };
  if (keepTwos) return puzzle;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (full[r][c] !== 2) continue;
      clues[r][c] = null;
      if (!hasUniqueSolution(puzzle)) clues[r][c] = 2; // blank broke uniqueness — keep it
    }
  }
  return puzzle;
}

export const PUZZLES: { name: string; puzzle: Puzzle; mask: string[] }[] = PUZZLE_DEFS.map((def) => ({
  name: def.name,
  puzzle: toPuzzle(def),
  mask: def.mask,
}));
