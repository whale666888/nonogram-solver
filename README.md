# Nonogram solver

Entry for make.fun's "Build the best nonogram solver, 2 December 2026"
(`nonogram-solver-01-run-20261202`). One program answers all 10 instances of a
set in a single run, within the 60 s wall budget for the whole set.

## Run

```sh
node main.ts
```

It reads `/input/<id>/puzzle.txt` and writes `/output/<id>/solution.txt`
(`MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` override the directories, as in
the kit's starter). Needs only Node 22+ and its built-in modules; nothing is
installed, no network, no clock reads.

## Method

- Exact line solving: forward/backward DP over each line's block placements,
  iterated to a fixed point over dirty rows and columns.
- Probing (work-budgeted): each unknown cell tried filled and empty; a value
  that contradicts is ruled out, cells both trials agree on are set.
- Depth-first search (work-budgeted, iterative, explicit stack) branching on
  the first unknown cell of the line with the fewest unknown cells.
- Every budget is counted in line solves, never in wall-clock time, so two
  executions write the same bytes. A puzzle not solved within its budget is
  still answered with its partial grid (unknown cells written empty), so every
  instance is always answered in the stated format.

## Practice-set result

6/10 solved (score 600,000; house baseline line-guess 1.0.0 scores 200,000),
10/10 answered, ~5 s for the whole set on one CPU. See the test report that
came with this delivery for the per-puzzle breakdown and fresh-draw checks.
