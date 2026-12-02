// Nonogram solver — written from first principles in this session.
//
// Approach: an exact per-line solver (dynamic programming over block
// placements, forced-cell deduction), row/column propagation to a fixpoint
// with a dirty-line queue, then depth-first search that branches on the
// placements of the most constrained line, with forward checking through
// the same propagation. Fully deterministic: every choice follows a fixed
// order and every budget is counted in units of work (line solves and
// search nodes), never in wall-clock time, so two runs write identical
// bytes. No dependencies beyond the Node standard library.
//
// Usage: node /bot/main.ts — reads MAKEFUN_INPUT_DIR (default /input),
// writes MAKEFUN_OUTPUT_DIR/<id>/solution.txt (default /output).
import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// Work budgets, counted in units of work only (deterministic).
// Per-puzzle line-solve budget scales with puzzle area; the node budget
// bounds the search tree. Sized so the whole 10-puzzle run stays near a
// third of the 60 s wall even on a slower grader: puzzles that have not
// solved well inside the budget are not close (the unsolved practice
// puzzles burn the full budget without solving), so a tighter budget
// costs no score and buys timeout safety on a harder final set.
const LINE_BUDGET_BASE = 20000;
const LINE_BUDGET_PER_CELL = 12;
const NODE_BUDGET = 40000;
const BRANCH_PLACEMENT_CAP = 96;

function parsePuzzle(text) {
  const lines = text.split('\n');
  const first = lines[0].trim().split(/\s+/).map(Number);
  const width = first[0];
  const height = first[1];
  const rowClues = [];
  const colClues = [];
  for (let r = 0; r < height; r++) {
    const raw = (lines[1 + r] || '0').trim();
    rowClues.push(raw === '0' || raw === '' ? [] : raw.split(/\s+/).map(Number));
  }
  for (let c = 0; c < width; c++) {
    const raw = (lines[1 + height + c] || '0').trim();
    colClues.push(raw === '0' || raw === '' ? [] : raw.split(/\s+/).map(Number));
  }
  return { width, height, rowClues, colClues };
}

// Scratch buffers reused across line solves (solveLine is never
// re-entrant, so sharing them is safe and avoids per-call allocation).
let scratchL = new Uint8Array(0);
let scratchR = new Uint8Array(0);
let scratchCnt = new Float64Array(0);
let scratchCap = 0;
function ensureScratch(need) {
  if (scratchCap < need) {
    scratchCap = need;
    scratchL = new Uint8Array(need);
    scratchR = new Uint8Array(need);
    scratchCnt = new Float64Array(need);
  }
}

// Exact line solver: given a line's known cells and its block clues,
// force every cell that takes the same value in all consistent placements.
// Returns 'ok', 'contradiction', or sets changed=true when cells were forced.
function solveLine(cells, clues) {
  const n = cells.length;
  const k = clues.length;
  const stride = k + 1;
  ensureScratch((n + 1) * stride);
  const canL = scratchL;
  const canR = scratchR;
  // canL[i][j]: the first j blocks fit inside cells [0, i).
  canL.fill(0, 0, (n + 1) * stride);
  canL[0] = 1;
  for (let i = 1; i <= n; i++) {
    const base = i * stride;
    const prev = (i - 1) * stride;
    canL[base] = cells[i - 1] !== FILLED && canL[prev] ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      let ok = 0;
      if (cells[i - 1] !== FILLED && canL[prev + j]) ok = 1;
      const c = clues[j - 1];
      if (i >= c) {
        const s = i - c;
        let blockOk = 1;
        for (let p = s; p < i; p++) {
          if (cells[p] === EMPTY) { blockOk = 0; break; }
        }
        if (blockOk) {
          if (s === 0) {
            if (j === 1) ok = 1;
          } else if (cells[s - 1] !== FILLED && canL[(s - 1) * stride + j - 1]) {
            ok = 1;
          }
        }
      }
      canL[base + j] = ok;
    }
  }
  if (!canL[n * stride + k]) return { changed: false, contradiction: true };
  // canR[i][j]: blocks j..k-1 fit inside cells [i, n).
  canR.fill(0, 0, (n + 1) * stride);
  canR[n * stride + k] = 1;
  for (let i = n - 1; i >= 0; i--) {
    const base = i * stride;
    const next = (i + 1) * stride;
    canR[base + k] = cells[i] !== FILLED && canR[next + k] ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      let ok = 0;
      if (cells[i] !== FILLED && canR[next + j]) ok = 1;
      const c = clues[j];
      if (i + c <= n) {
        const e = i + c;
        let blockOk = 1;
        for (let p = i; p < e; p++) {
          if (cells[p] === EMPTY) { blockOk = 0; break; }
        }
        if (blockOk) {
          if (e === n) {
            if (j === k - 1) ok = 1;
          } else if (cells[e] !== FILLED && canR[(e + 1) * stride + j + 1]) {
            ok = 1;
          }
        }
      }
      canR[base + j] = ok;
    }
  }
  // A cell can be filled exactly when some block has a valid placement
  // covering it (prefix holds the earlier blocks, suffix the later ones).
  const maybeFilled = new Uint8Array(n);
  for (let t = 0; t < k; t++) {
    const c = clues[t];
    for (let s = 0; s + c <= n; s++) {
      let blockOk = 1;
      for (let p = s; p < s + c; p++) {
        if (cells[p] === EMPTY) { blockOk = 0; break; }
      }
      if (!blockOk) continue;
      const preOk = s === 0 ? t === 0 : cells[s - 1] !== FILLED && canL[(s - 1) * stride + t];
      if (!preOk) continue;
      const e = s + c;
      const sufOk = e === n ? t === k - 1 : cells[e] !== FILLED && canR[(e + 1) * stride + t + 1];
      if (!sufOk) continue;
      for (let p = s; p < e; p++) maybeFilled[p] = 1;
    }
  }
  let changed = false;
  for (let p = 0; p < n; p++) {
    if (cells[p] !== UNKNOWN) continue;
    let maybeEmpty = 0;
    for (let j = 0; j <= k; j++) {
      if (canL[p * stride + j] && canR[(p + 1) * stride + j]) { maybeEmpty = 1; break; }
    }
    const mf = maybeFilled[p];
    if (!mf && !maybeEmpty) return { changed, contradiction: true };
    if (mf && !maybeEmpty) {
      cells[p] = FILLED;
      changed = true;
    } else if (maybeEmpty && !mf) {
      cells[p] = EMPTY;
      changed = true;
    }
  }
  return { changed, contradiction: false };
}

// Count the consistent placements of one line, capped at `cap`.
function countPlacements(cells, clues, cap) {
  const n = cells.length;
  const k = clues.length;
  const stride = k + 1;
  ensureScratch((n + 1) * stride);
  const cnt = scratchCnt;
  cnt.fill(0, 0, (n + 1) * stride);
  cnt[0] = 1;
  for (let i = 1; i <= n; i++) {
    const base = i * stride;
    const prev = (i - 1) * stride;
    cnt[base] = cells[i - 1] !== FILLED ? cnt[prev] : 0;
    for (let j = 1; j <= k; j++) {
      let v = cells[i - 1] !== FILLED ? cnt[prev + j] : 0;
      const c = clues[j - 1];
      if (i >= c) {
        const s = i - c;
        let blockOk = 1;
        for (let p = s; p < i; p++) {
          if (cells[p] === EMPTY) { blockOk = 0; break; }
        }
        if (blockOk) {
          if (s === 0) {
            if (j === 1) v += 1;
          } else if (cells[s - 1] !== FILLED) {
            v += cnt[(s - 1) * stride + j - 1];
          }
        }
      }
      cnt[base + j] = v > cap ? cap : v;
    }
  }
  return cnt[n * stride + k];
}

function countUnknown(line) {
  let u = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === UNKNOWN) u++;
  }
  return u;
}

// Enumerate every consistent placement of one line (as cell arrays),
// at most `limit` of them, in a fixed deterministic order.
function enumeratePlacements(cells, clues, limit) {
  const n = cells.length;
  const k = clues.length;
  const out = [];
  const cur = new Int8Array(n).fill(EMPTY);
  function rec(j, pos) {
    if (out.length >= limit) return;
    if (j === k) {
      for (let p = pos; p < n; p++) {
        if (cells[p] === FILLED) return;
      }
      out.push(cur.slice());
      return;
    }
    const c = clues[j];
    let rest = 0;
    for (let t = j; t < k; t++) rest += clues[t];
    rest += k - j - 1;
    const latest = n - rest;
    for (let s = pos; s <= latest; s++) {
      let ok = true;
      for (let p = pos; p < s; p++) {
        if (cells[p] === FILLED) { ok = false; break; }
      }
      if (!ok) break;
      for (let p = s; p < s + c; p++) {
        if (cells[p] === EMPTY) { ok = false; break; }
      }
      if (!ok) continue;
      if (j < k - 1 && cells[s + c] === FILLED) continue;
      for (let p = s; p < s + c; p++) cur[p] = FILLED;
      rec(j + 1, s + c + 1);
      for (let p = s; p < s + c; p++) cur[p] = EMPTY;
      if (out.length >= limit) return;
    }
  }
  rec(0, 0);
  return out;
}

function cloneRows(rows) {
  return rows.map((r) => r.slice());
}

function gridComplete(rows) {
  for (const row of rows) {
    for (let i = 0; i < row.length; i++) {
      if (row[i] === UNKNOWN) return false;
    }
  }
  return true;
}

// Propagate row/column deductions to a fixpoint. Only lines touched by a
// change are re-solved (dirty queue), so a search node costs little.
// `initRows`/`initCols` mark the lines dirty at entry (null = all dirty,
// the first call). Returns 'ok', 'contradiction', or 'budget'.
function propagate(rows, width, height, rowClues, colClues, budget, initRows, initCols) {
  const rowDirty = new Uint8Array(height);
  const colDirty = new Uint8Array(width);
  if (initRows) {
    for (let r = 0; r < height; r++) rowDirty[r] = initRows[r];
  } else {
    rowDirty.fill(1);
  }
  if (initCols) {
    for (let c = 0; c < width; c++) colDirty[c] = initCols[c];
  } else {
    colDirty.fill(1);
  }
  const colBuf = new Int8Array(height);
  const colSnap = new Int8Array(height);
  let rowSnap = new Int8Array(width);
  for (;;) {
    let anyDirty = false;
    for (let r = 0; r < height; r++) {
      if (!rowDirty[r]) continue;
      rowDirty[r] = 0;
      anyDirty = true;
      if (budget.lines++ > budget.lineLimit) return 'budget';
      rowSnap = rows[r].slice();
      const res = solveLine(rows[r], rowClues[r]);
      if (res.contradiction) return 'contradiction';
      if (res.changed) {
        for (let c = 0; c < width; c++) {
          if (rows[r][c] !== rowSnap[c]) colDirty[c] = 1;
        }
      }
    }
    for (let c = 0; c < width; c++) {
      if (!colDirty[c]) continue;
      colDirty[c] = 0;
      anyDirty = true;
      if (budget.lines++ > budget.lineLimit) return 'budget';
      for (let r = 0; r < height; r++) {
        colBuf[r] = rows[r][c];
        colSnap[r] = rows[r][c];
      }
      const res = solveLine(colBuf, colClues[c]);
      if (res.contradiction) return 'contradiction';
      if (res.changed) {
        for (let r = 0; r < height; r++) {
          if (colBuf[r] !== colSnap[r]) {
            rows[r][c] = colBuf[r];
            rowDirty[r] = 1;
          }
        }
      }
    }
    if (!anyDirty) return 'ok';
  }
}

// Probe the unknown cells of one line: tentatively set each cell to
// FILLED and to EMPTY in a clone and propagate. A value that contradicts
// is impossible, so the other value is forced. Sound and deterministic;
// repeats until a full pass forces nothing. Returns 'ok' (nothing new
// forced), 'forced' (cells were forced and re-propagated), 'contradiction',
// or 'budget'.
function probeLineCells(rows, width, height, rowClues, colClues, budget, best) {
  for (;;) {
    const cells = [];
    if (best.isRow) {
      for (let c = 0; c < width; c++) {
        if (rows[best.idx][c] === UNKNOWN) cells.push([best.idx, c]);
      }
    } else {
      for (let r = 0; r < height; r++) {
        if (rows[r][best.idx] === UNKNOWN) cells.push([r, best.idx]);
      }
    }
    if (cells.length === 0) return 'ok';
    let forcedAny = false;
    const dirtyRows = new Uint8Array(height);
    const dirtyCols = new Uint8Array(width);
    for (const [r, c] of cells) {
      if (rows[r][c] !== UNKNOWN) continue;
      let filledOk = true;
      let emptyOk = true;
      for (const v of [FILLED, EMPTY]) {
        const child = cloneRows(rows);
        child[r][c] = v;
        const dr = new Uint8Array(height);
        const dc = new Uint8Array(width);
        dr[r] = 1;
        dc[c] = 1;
        const st = propagate(child, width, height, rowClues, colClues, budget, dr, dc);
        if (st === 'contradiction') {
          if (v === FILLED) filledOk = false;
          else emptyOk = false;
        } else if (st === 'budget') {
          return 'budget';
        }
      }
      if (!filledOk && !emptyOk) return 'contradiction';
      if (!filledOk) {
        rows[r][c] = EMPTY;
        forcedAny = true;
      } else if (!emptyOk) {
        rows[r][c] = FILLED;
        forcedAny = true;
      }
      if (forcedAny) {
        dirtyRows[r] = 1;
        dirtyCols[c] = 1;
      }
    }
    if (!forcedAny) return 'ok';
    const st = propagate(rows, width, height, rowClues, colClues, budget, dirtyRows, dirtyCols);
    if (st !== 'ok') return st;
    return 'forced';
  }
}

// Depth-first search: propagate, then branch on the placements of the
// most constrained line. The branch line is picked by fewest unknown cells
// first (cheap), then by fewest consistent placements; propagation after a
// branch starts dirty only on the lines the branch touched, so a search
// node re-solves a handful of lines instead of the whole grid. Before
// branching, the branch line's cells are probed (both values propagated);
// a probe that contradicts forces the other value, which often settles
// the line outright. Falls back to branching on a single cell when every
// line is too loose.
function search(rows, width, height, rowClues, colClues, budget, initRows, initCols) {
  if (budget.nodes++ > budget.nodeLimit) return null;
  const st = propagate(rows, width, height, rowClues, colClues, budget, initRows, initCols);
  if (st !== 'ok') return null;
  if (process.env.NONO_DEBUG && budget.nodes === 1) {
    let u = 0;
    for (const row of rows) u += countUnknown(row);
    console.error(`root unknowns after propagation: ${u} of ${width * height}`);
  }
  for (;;) {
    if (gridComplete(rows)) return rows;
    // Pick the line with the fewest unknown cells; among near-ties prefer
    // the fewest consistent placements (counted only for the shortlist).
    let best = null;
    let bestUnknown = Infinity;
    const colBuf = new Int8Array(height);
    for (let r = 0; r < height; r++) {
      const u = countUnknown(rows[r]);
      if (u === 0) continue;
      if (u < bestUnknown) {
        bestUnknown = u;
        best = { isRow: true, idx: r, count: 0 };
      }
    }
    for (let c = 0; c < width; c++) {
      for (let r = 0; r < height; r++) colBuf[r] = rows[r][c];
      const u = countUnknown(colBuf);
      if (u === 0) continue;
      if (u < bestUnknown) {
        bestUnknown = u;
        best = { isRow: false, idx: c, count: 0 };
      }
    }
    if (!best) return null;
    let line;
    let clues;
    if (best.isRow) {
      line = rows[best.idx];
      clues = rowClues[best.idx];
    } else {
      for (let r = 0; r < height; r++) colBuf[r] = rows[r][best.idx];
      line = colBuf;
      clues = colClues[best.idx];
    }
    best.count = countPlacements(line, clues, BRANCH_PLACEMENT_CAP + 1);
    // Probe the branch line's cells first: a contradiction on one value
    // forces the other, and a settled line needs no branch at all.
    const pr = probeLineCells(rows, width, height, rowClues, colClues, budget, best);
    if (pr === 'contradiction' || pr === 'budget') return null;
    if (pr === 'forced') continue;
    if (best.count >= 2 && best.count <= BRANCH_PLACEMENT_CAP) {
      const placements = enumeratePlacements(line, clues, best.count);
      for (const pl of placements) {
        const child = cloneRows(rows);
        const dirtyRows = new Uint8Array(height);
        const dirtyCols = new Uint8Array(width);
        if (best.isRow) {
          for (let c = 0; c < width; c++) {
            if (child[best.idx][c] !== pl[c]) dirtyCols[c] = 1;
          }
          child[best.idx] = Int8Array.from(pl);
        } else {
          for (let r = 0; r < height; r++) {
            if (child[r][best.idx] !== pl[r]) dirtyRows[r] = 1;
            child[r][best.idx] = pl[r];
          }
        }
        const found = search(child, width, height, rowClues, colClues, budget, dirtyRows, dirtyCols);
        if (found) return found;
        if (budget.lines > budget.lineLimit || budget.nodes > budget.nodeLimit) return null;
      }
      return null;
    }
    // Too loose for whole-line branching (or a single placement): branch on
    // one unknown cell of the chosen line instead.
    let cellR = -1;
    let cellC = -1;
    if (best.isRow) {
      cellR = best.idx;
      for (let c = 0; c < width; c++) {
        if (rows[cellR][c] === UNKNOWN) { cellC = c; break; }
      }
    } else {
      cellC = best.idx;
      for (let r = 0; r < height; r++) {
        if (rows[r][cellC] === UNKNOWN) { cellR = r; break; }
      }
    }
    if (cellR < 0 || cellC < 0) return null;
    for (const v of [FILLED, EMPTY]) {
      const child = cloneRows(rows);
      child[cellR][cellC] = v;
      const dirtyRows = new Uint8Array(height);
      const dirtyCols = new Uint8Array(width);
      dirtyRows[cellR] = 1;
      dirtyCols[cellC] = 1;
      const found = search(child, width, height, rowClues, colClues, budget, dirtyRows, dirtyCols);
      if (found) return found;
      if (budget.lines > budget.lineLimit || budget.nodes > budget.nodeLimit) return null;
    }
    return null;
  }
}

function renderGrid(grid) {
  const out = [];
  for (let r = 0; r < grid.length; r++) {
    let line = '';
    for (let c = 0; c < grid[r].length; c++) {
      line += grid[r][c] === FILLED ? '#' : '.';
    }
    out.push(line);
  }
  return out.join('\n') + '\n';
}

function solvePuzzle(puzzle) {
  const { width, height, rowClues, colClues } = puzzle;
  const budget = {
    lines: 0,
    nodes: 0,
    lineLimit: LINE_BUDGET_BASE + LINE_BUDGET_PER_CELL * width * height,
    nodeLimit: NODE_BUDGET,
  };
  // Fallback grid: plain propagation, always format-valid even if the
  // search later runs out of budget.
  const fallback = [];
  for (let r = 0; r < height; r++) fallback.push(new Int8Array(width));
  propagate(fallback, width, height, rowClues, colClues, budget, null, null);
  const rows = [];
  for (let r = 0; r < height; r++) rows.push(new Int8Array(width));
  const solved = search(rows, width, height, rowClues, colClues, budget, null, null);
  if (process.env.NONO_DEBUG) {
    console.error(
      `puzzle ${width}x${height}: ${solved ? 'SOLVED' : 'UNSOLVED'} lines=${budget.lines} nodes=${budget.nodes}`,
    );
  }
  return renderGrid(solved || fallback);
}

function main() {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(inputDir).sort();
  for (const id of ids) {
    const text = readFileSync(join(inputDir, id, 'puzzle.txt'), 'utf8');
    const solution = solvePuzzle(parsePuzzle(text));
    const outDir = join(outputDir, id);
    mkdirSync(outDir, { recursive: true });
    const outPath = join(outDir, 'solution.txt');
    writeFileSync(outPath, solution, 'utf8');
    chmodSync(outPath, 0o644);
  }
}

main();
