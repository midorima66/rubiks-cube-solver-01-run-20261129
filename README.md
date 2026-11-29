[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/midorima66/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/midorima66/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

# Rubik's Cube solver

My entry for the make.fun bounty
[rubiks-cube-solver-01-run-20261129](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129).

A two-phase cube solver (Kociemba's algorithm), written from scratch in a
single dependency-free `main.ts`. It reads the ten scrambled cubes of a set
from `/input/<id>/cube.txt` (54 facelets, faces in U R F D L B order) and
writes a solution in the half-turn metric to `/output/<id>/solution.txt`.

## How it works

- The cube is held in cubie form (corner/edge permutation and orientation).
  Phase 1 searches (IDA*) over corner twist, edge flip and the slice
  coordinate until the cube lies in the subgroup `<U, D, R2, F2, L2, B2>`;
  phase 2 finishes it inside that subgroup. All move and pruning tables are
  generated at startup from representative states and breadth-first searches
  — nothing large is shipped.
- Instead of settling for the first decomposition, the solver enumerates many
  first-phase sequences at depths near the minimum and keeps the shortest
  total it can find, always hunting one move below the incumbent.
- Each cube is attacked from six views: the three choices of vertical axis
  (found by re-describing the cube under whole-cube rotations, computed from
  a 3D model of the facelets) times the cube and its inverse. The shortest
  solution across all views wins.
- The search never reads the clock. Work is budgeted in expanded nodes
  against fixed per-cube limits, so repeated runs on the same input produce
  byte-identical output.

## Running

```
node main.ts   # with the set mounted at /input, answers written to /output
```

Node 22, built-in modules only.
