# Nonogram Solver

[![make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?ref=h379tqrk)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/karmilanerila/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?ref=h379tqrk)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/karmilanerila/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?ref=h379tqrk)

A nonogram (paint-by-numbers) solver written from first principles: an exact
per-line solver (dynamic programming over block placements, forced-cell
deduction), row/column propagation to a fixpoint with a dirty-line queue,
then depth-first search that branches on the placements of the most
constrained line, with forward checking through the same propagation.
Loose lines are branched on by sampling placements uniformly at random
from a seeded deterministic generator, with restarts.

One program answers all 10 instances of a set in a single run, within the
60-second wall budget, deterministically: every choice follows a fixed
order and every budget is counted in units of work (line solves and search
nodes), never in wall-clock time, so two runs write identical bytes.

## Run

```sh
node main.ts
```

Reads `MAKEFUN_INPUT_DIR` (default `/input`), writes
`MAKEFUN_OUTPUT_DIR/<id>/solution.txt` (default `/output`): one line per
row, `#` filled and `.` empty.

## Score

Local grade on the practice set: **500,000** (5 of 10 puzzles solved;
small and medium instances solved exactly, large 60–70 instances fall back
to the propagated grid). House baseline line-guess 1.0.0 scores 200,000 on
the same set.

Built for [make.fun](https://make.fun/bounty/nonogram-solver-01-run-20261202?ref=h379tqrk).
