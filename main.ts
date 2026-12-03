// Nonogram solver for make.fun's nonogram-solver-01-run-20261202.
// One program answers 10 instances in one run, within 60 s wall for the whole set.
// Method: exact line solving (forward/backward DP over each line's block placements),
// work-budgeted probing (try each unknown cell both ways; a value that contradicts
// is ruled out), then depth-first search branching on the first unknown cell of the
// line with the fewest unknown cells. All budgets are counted in line solves, never
// in wall-clock time, so two executions write the same bytes. A puzzle that is not
// solved within its budget is still answered with its partial grid (unknown cells
// written empty), which is a valid answer file, so every instance is always answered.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// Work budgets, counted in line solves (deterministic; never the clock).
const PROBE_BUDGET = (w, h) => (Math.max(w, h) <= 30 ? 40000 : Math.max(w, h) <= 50 ? 100000 : 4000);
const DFS_BUDGET = (w, h) => (Math.max(w, h) <= 30 ? 10000 : Math.max(w, h) <= 50 ? 30000 : 15000);
const GLOBAL_BUDGET = 250000; // line solves over the whole set

let workTotal = 0;

/** Read puzzle.txt: "<width> <height>", then one clue line per row, then per column. */
function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  return {
    width, height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

/**
 * One line solved exactly: `line` (cells) against `clue`. Writes every cell all
 * consistent placements agree on into `out`, answers true; answers false when no
 * placement fits. Forward/backward dynamic programming over block placements.
 */
function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  const emptyBefore = new Int32Array(L + 1);
  const filledBefore = new Int32Array(L + 1);
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => emptyBefore[b] - emptyBefore[a] === 0;
  const noFilled = (a, b) => filledBefore[b] - filledBefore[a] === 0;
  // fwd[j * (L + 1) + i]: blocks 0..j-1 fit in [0, i).
  const W1 = L + 1;
  const fwd = new Uint8Array((k + 1) * W1);
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    for (let i = 1; i <= L; i++) {
      let ok = fwd[j * W1 + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        if (j === 1) ok = fwd[s] === 1;
        else ok = s >= 1 && line[s - 1] !== FILLED && fwd[(j - 1) * W1 + s - 1] === 1;
      }
      fwd[j * W1 + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;
  // bwd[j * (L + 2) + i]: blocks j..k-1 fit in [i, L).
  const W2 = L + 2;
  const bwd = new Uint8Array((k + 1) * W2);
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[j * W2 + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) ok = bwd[k * W2 + e] === 1;
        else ok = e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      }
      bwd[j * W2 + i] = ok ? 1 : 0;
    }
  }
  const canEmpty = new Uint8Array(L);
  const fillMark = new Int32Array(L + 1);
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) { canEmpty[c] = 1; break; }
    }
  }
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const f = run > 0;
    const e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

/**
 * Line solving to a fixed point on `grid` (changed in place), from the dirty lines
 * given (all of them by default). Returns {status, work}; work counts line solves.
 * Stops at `budget` with status 'stuck'.
 */
function lineSolve(puzzle, grid, budget, dirtyRows = null, dirtyCols = null) {
  const { width: W, height: H, rows, cols } = puzzle;
  const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  let work = 0;
  for (let more = true; more;) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) { rowBuf[x] = grid[y * W + x]; if (rowBuf[x] === UNKNOWN) unknown++; }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      if (!solveLine(rowBuf, rows[y], rowOut)) return { status: 'contradiction', work };
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) { grid[y * W + x] = rowOut[x]; colDirty[x] = 1; more = true; }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) { colBuf[y] = grid[y * W + x]; if (colBuf[y] === UNKNOWN) unknown++; }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      if (!solveLine(colBuf, cols[x], colOut)) return { status: 'contradiction', work };
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) { grid[y * W + x] = colOut[y]; rowDirty[y] = 1; more = true; }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return { status: 'stuck', work };
  return { status: verify(puzzle, grid) ? 'solved' : 'contradiction', work };
}

/** Whether a grid with no unknown cell satisfies every clue. */
function verify(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) if (!same(lineClue(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
  for (let x = 0; x < W; x++) if (!same(lineClue(Array.from({ length: H }, (_, y) => grid[y * W + x])), cols[x])) return false;
  return true;
}

function lineClue(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) { out.push(run); run = 0; }
  }
  if (run > 0) out.push(run);
  return out;
}

/** Line solving with one cell set, on a copy: the copy and its status. */
function trial(puzzle, grid, cell, value, budget) {
  const g = grid.slice();
  g[cell] = value;
  const { width: W, height: H } = puzzle;
  const dr = new Uint8Array(H);
  const dc = new Uint8Array(W);
  dr[(cell / W) | 0] = 1;
  dc[cell % W] = 1;
  const r = lineSolve(puzzle, g, budget, dr, dc);
  return { grid: g, status: r.status, work: r.work };
}

/**
 * Probing on `grid` (changed in place), within `budget` line solves: line solving,
 * then each unknown cell tried filled and empty; a value that contradicts is ruled
 * out, the cells both trials agree on are set, until a full pass moves nothing.
 */
function probe(puzzle, grid, budget) {
  let work = 0;
  let r = lineSolve(puzzle, grid, budget);
  work += r.work;
  if (r.status !== 'stuck' || work > budget) return { status: r.status, work };
  for (let moved = true; moved;) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      if (work >= budget) return { status: 'stuck', work };
      const a = trial(puzzle, grid, cell, FILLED, budget - work);
      work += a.work;
      if (a.status === 'solved') { grid.set(a.grid); return { status: 'solved', work }; }
      if (work >= budget) return { status: 'stuck', work };
      const b = trial(puzzle, grid, cell, EMPTY, budget - work);
      work += b.work;
      if (work > budget) return { status: 'stuck', work };
      if (b.status === 'solved' && a.status === 'contradiction') { grid.set(b.grid); return { status: 'solved', work }; }
      if (a.status === 'contradiction' && b.status === 'contradiction') return { status: 'contradiction', work };
      let changed = false;
      if (a.status === 'contradiction') { grid.set(b.grid); changed = true; }
      else if (b.status === 'contradiction') { grid.set(a.grid); changed = true; }
      else {
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) { grid[i] = a.grid[i]; changed = true; }
        }
        if (changed) {
          r = lineSolve(puzzle, grid, budget - work);
          work += r.work;
          if (r.status !== 'stuck') return { status: r.status, work };
        }
      }
      if (changed) moved = true;
    }
  }
  return { status: 'stuck', work };
}

/** The unknown cell to branch on: the first unknown cell of the line with the fewest unknown cells. */
function branchCell(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  return best;
}

/**
 * Depth-first search for one solution, within `budget` line solves (plus the work
 * already spent, counted in workTotal). Iterative, with an explicit stack, so the
 * search depth is not limited by the call stack. Returns the solved grid, or null.
 */
function search(puzzle, start, budget) {
  const startWork = workTotal;
  const limit = () => startWork + budget - workTotal;
  // A stack frame: {grid, cell, next} where next is the next value to try (0/1).
  const stack = [{ grid: start.slice(), cell: -1, next: 0 }];
  while (stack.length > 0) {
    if (workTotal - startWork >= budget) return null;
    const frame = stack[stack.length - 1];
    if (frame.cell === -1) {
      const r = lineSolve(puzzle, frame.grid, limit());
      workTotal += r.work;
      if (workTotal - startWork >= budget) return null;
      if (r.status === 'contradiction') { stack.pop(); continue; }
      if (r.status === 'solved') return frame.grid;
      frame.cell = branchCell(puzzle, frame.grid);
      if (frame.cell < 0) { stack.pop(); continue; }
      frame.next = 0;
    }
    if (frame.next >= 2) { stack.pop(); continue; }
    const value = frame.next++ === 0 ? FILLED : EMPTY;
    const g = frame.grid.slice();
    g[frame.cell] = value;
    stack.push({ grid: g, cell: -1, next: 0 });
  }
  return null;
}

/** Solve one puzzle; always returns a grid (solved, or the best partial found). */
function solvePuzzle(puzzle) {
  const { width: W, height: H } = puzzle;
  const grid = new Int8Array(W * H);
  const remain = GLOBAL_BUDGET - workTotal;
  if (remain <= 0) return grid;
  const probeBudget = Math.min(PROBE_BUDGET(W, H), remain);
  const pr = probe(puzzle, grid, probeBudget);
  workTotal += pr.work;
  if (pr.status === 'solved') return grid;
  if (pr.status === 'contradiction') return new Int8Array(W * H); // cannot happen on a generated puzzle; stay valid
  const remain2 = GLOBAL_BUDGET - workTotal;
  if (remain2 <= 0) return grid;
  const dfsBudget = Math.min(DFS_BUDGET(W, H), remain2);
  const sol = search(puzzle, grid, dfsBudget);
  return sol ?? grid;
}

function gridText(puzzle, grid) {
  const out = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const puzzle = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const grid = solvePuzzle(puzzle);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}
