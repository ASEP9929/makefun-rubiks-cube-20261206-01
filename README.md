# Rubik's Cube Solver — make.fun bounty entry

[![Bounty](https://img.shields.io/badge/make.fun-bounty-blue)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![Practice score](https://img.shields.io/badge/practice%20score-702992-brightgreen)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![Node 22](https://img.shields.io/badge/node-%3E%3D22.18-green)](https://nodejs.org)

Entry for [Build the best Rubik's Cube solver, 6 December 2026](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
(`rubiks-cube-solver-01-run-20261206`, $150, no entry fee).

## What it does

`main.ts` (Node 22, no dependencies, pure TypeScript) reads the 10 scrambled
cubes at `/input/<id>/cube.txt` (54-letter facelet strings, Kociemba order
U,R,F,D,L,B) and writes a solving move string to `/output/<id>/solution.txt`
for each, in one run of at most 60 seconds.

## Approach

A from-scratch implementation of Herbert Kociemba's two-phase algorithm:

- Cubie model (corner/edge permutation + orientation) parsed from facelets.
- Coordinates: twist (2187), flip (2048), slice-edge permutation FRtoBR
  (11880), URFtoDLF (20160), URtoDF (20160), URtoUL / UBtoDF (1320 each).
- Move tables and pruning tables (slice+flip, slice+twist, slice+URtoDF+parity,
  slice+URFtoDLF+parity) built at runtime by BFS; URtoDF is reached after
  phase 1 by merging URtoUL + UBtoDF, since its full range is 665,280 and only
  the 20,160 phase-2 values fit the table.
- IDA* two-phase search (phase 1 into `<U, D, R2, F2, L2, B2>`, phase 2 inside
  it), budgeted strictly by **node count** — never by the wall clock — so two
  executions write identical bytes.
- Each cube is solved twice: forward and on its inverse cube (the inverted
  solution solves the original with the same length); the shorter wins.
  A 22-move first-solution search is the fallback.

## Practice-set results (kit scorer)

| instance | moves | par | points (x1,000) |
|----------|-------|-----|-----------------|
| i001 | 19 | 16 | 767,313 |
| i002 | 20 | 14 | 592,000 |
| i003 | 20 | 15 | 650,000 |
| i004 | 20 | 14 | 592,000 |
| i005 | 19 | 16 | 767,313 |
| i006 | 20 | 14 | 592,000 |
| i007 | 20 | 16 | 712,000 |
| i008 | 18 | 15 | 755,556 |
| i009 | 19 | 15 | 698,615 |
| i010 | 16 | 15 | 903,125 |

**Practice score: 702,992 / 1,000,000** (house baseline two-phase 1.0.0:
585,405). All 10 instances answered, deterministic (two runs byte-identical),
whole repo ~22 KB (limit 1 MiB), one run ~21 s for the set (limit 60 s).

## Run locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=path/to/kit/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## License

MIT (see `LICENSE`).
