// Rubik's Cube solver: Herbert Kociemba's two-phase algorithm, implemented from scratch.
// Reads /input/<id>/cube.txt (54-letter facelet string, Kociemba order U,R,F,D,L,B) and writes
// /output/<id>/solution.txt (moves separated by spaces, half-turn metric).
// Deterministic: the search is budgeted by node count, never by the wall clock.
// Usage: node main.ts   (MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override the mounts)

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const FACES = 'URFDLB';
const MOVE_NAMES = ['U', 'U2', "U'", 'R', 'R2', "R'", 'F', 'F2', "F'", 'D', 'D2', "D'", 'L', 'L2', "L'", 'B', 'B2', "B'"];

// ---------------------------------------------------------------- cubie model
// Corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB (0..7); edges UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR (0..11).
// Facelet index of a facelet: 9*face + (row-major position 0..8), faces in U,R,F,D,L,B order.
// Corner facelets [U/D facelet, then the other two in clockwise order]:
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six clockwise quarter turns as cubie maps: new[place] = old[map[place]],
// orientation added mod 3 (corners) / mod 2 (edges). Standard Kociemba tables.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

interface Cubie { cp: number[]; co: number[]; ep: number[]; eo: number[]; }

function identity(): Cubie {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

/** Apply one clockwise quarter turn of face f (0..5) to the cubie. */
function quarter(c: Cubie, f: number): void {
  const m = BASIC[f];
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let to = 0; to < 8; to++) { const from = m.cp[to]; cp[to] = c.cp[from]; co[to] = (c.co[from] + m.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = m.ep[to]; ep[to] = c.ep[from]; eo[to] = (c.eo[from] + m.eo[to]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
}

/** Apply move number m (face*3 + power: 0 quarter, 1 half, 2 counter-quarter). */
function applyMove(c: Cubie, m: number): void {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) quarter(c, f);
}

/** Parse a 54-letter facelet string into cubie form, or null when it names no cube. */
export function fromFacelets(s: string): Cubie | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = identity();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------- combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) s = (s * (n - i)) / (i + 1);
  return s;
}

// Index of the tracked cubies lo..hi inside perm (positions 0..n-1):
// index = combination-rank * k! + Lehmer-rank (colex combination ranking).
export function permGet(perm: number[], lo: number, hi: number): number {
  const k = hi - lo + 1;
  const pos: number[] = []; const vals: number[] = [];
  for (let p = 0; p < perm.length; p++) if (perm[p] >= lo && perm[p] <= hi) { pos.push(p); vals.push(perm[p]); }
  let a = 0;
  for (let i = 0; i < k; i++) a += cnk(pos[i], i + 1);
  let b = 0;
  const rem: number[] = [];
  for (let v = lo; v <= hi; v++) rem.push(v);
  for (let i = 0; i < k; i++) {
    const idx = rem.indexOf(vals[i]);
    b += idx * FACT[k - 1 - i];
    rem.splice(idx, 1);
  }
  return a * FACT[k] + b;
}

export function permSet(index: number, lo: number, hi: number, n: number, perm: number[]): void {
  const k = hi - lo + 1;
  let a = Math.floor(index / FACT[k]);
  let b = index % FACT[k];
  const s: number[] = new Array(k);
  for (let i = k - 1; i >= 0; i--) {
    let sv = i;
    while (cnk(sv + 1, i + 1) <= a) sv++;
    s[i] = sv;
    a -= cnk(sv, i + 1);
  }
  const rem: number[] = [];
  for (let v = lo; v <= hi; v++) rem.push(v);
  const vals: number[] = new Array(k);
  for (let i = 0; i < k; i++) {
    const f = FACT[k - 1 - i];
    const idx = Math.floor(b / f);
    b %= f;
    vals[i] = rem[idx];
    rem.splice(idx, 1);
  }
  const rest: number[] = [];
  for (let v = 0; v < n; v++) if (v < lo || v > hi) rest.push(v);
  let si = 0; let ri = 0;
  for (let p = 0; p < n; p++) {
    if (si < k && s[si] === p) { perm[p] = vals[si]; si++; }
    else { perm[p] = rest[ri]; ri++; }
  }
}

const twistGet = (c: Cubie): number => {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
  return v;
};
const twistSet = (c: Cubie, t: number): void => {
  let parity = 0;
  for (let i = 6; i >= 0; i--) { const o = t % 3; t = (t / 3) | 0; c.co[i] = o; parity += o; }
  c.co[7] = (3 - (parity % 3)) % 3;
};
const flipGet = (c: Cubie): number => {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
  return v;
};
const flipSet = (c: Cubie, f: number): void => {
  let parity = 0;
  for (let i = 10; i >= 0; i--) { const o = f % 2; f = (f / 2) | 0; c.eo[i] = o; parity += o; }
  c.eo[11] = (2 - (parity % 2)) % 2;
};

function cornerParity(c: Cubie): number {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------- tables
const N_TWIST = 2187, N_FLIP = 2048, N_FRTOBR = 11880;
const N_URFTODLF = 20160, N_URTODF = 20160, N_URTOUL = 1320, N_UBTODF = 1320;
const N_SLICE = 495, N_SLICE2 = 24;
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16]; // U,U2,U',R2,F2,D,D2,D',L2,B2
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Moves allowed after a move of face `last` (6 = start): never the same face twice,
// and opposite faces only in the order U-then-D, R-then-L, F-then-B.
const NEXT1: number[][] = [];
const NEXT2: number[][] = [];
for (let last = 0; last < 7; last++) {
  const a: number[] = []; const b: number[] = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && face !== last - 3)) {
      for (let p = 0; p < 3; p++) a.push(face * 3 + p);
    }
  }
  for (const m of MOVES2) {
    const face = (m / 3) | 0;
    if (last === 6 || (face !== last && face !== last - 3)) b.push(m);
  }
  NEXT1.push(a); NEXT2.push(b);
}

interface Tables {
  twist: Int32Array; flip: Int32Array; frtobr: Int32Array;
  urftodlf: Int32Array; urtodf: Int32Array; urtoul: Int32Array; ubtodf: Int32Array;
  merge: Int32Array; // (URtoUL, UBtoDF) -> URtoDF, both < 336 after phase 1
  sliceFlip: Uint8Array; sliceTwist: Uint8Array;
  p2df: Uint8Array; p2dlf: Uint8Array;
  b2t: Int8Array; // slice-edge permutation (0..23) under a phase-2 move
}

function buildMoveTable(kind: 'twist' | 'flip' | 'frtobr' | 'urftodlf' | 'urtodf' | 'urtoul' | 'ubtodf', size: number): Int32Array {
  const table = new Int32Array(size * 18);
  const c = identity();
  for (let i = 0; i < size; i++) {
    if (kind === 'twist') twistSet(c, i);
    else if (kind === 'flip') flipSet(c, i);
    else if (kind === 'frtobr') permSet(i, 8, 11, 12, c.ep);
    else if (kind === 'urftodlf') permSet(i, 0, 5, 8, c.cp);
    else if (kind === 'urtoul') permSet(i, 0, 2, 12, c.ep);
    else if (kind === 'ubtodf') permSet(i, 3, 5, 12, c.ep);
    else permSet(i, 0, 5, 12, c.ep);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        quarter(c, f);
        table[i * 18 + f * 3 + k] =
          kind === 'twist' ? twistGet(c) :
          kind === 'flip' ? flipGet(c) :
          kind === 'frtobr' ? permGet(c.ep, 8, 11) :
          kind === 'urftodlf' ? permGet(c.cp, 0, 5) :
          kind === 'urtoul' ? permGet(c.ep, 0, 2) :
          kind === 'ubtodf' ? permGet(c.ep, 3, 5) :
          permGet(c.ep, 0, 5);
      }
      quarter(c, f); // 4th quarter turn restores the coordinate
    }
  }
  return table;
}

/** Breadth-first pruning table: t[i] = distance from `start` under `moves` with transition `next`. */
function buildPrune(size: number, moves: number[], next: (i: number, m: number) => number, start = 0): Uint8Array {
  const t = new Uint8Array(size).fill(255);
  t[start] = 0;
  const q = new Int32Array(size);
  let qh = 0; let qt = 0;
  q[qt++] = start;
  while (qh < qt) {
    const i = q[qh++];
    const d = t[i] + 1;
    for (const m of moves) {
      const j = next(i, m);
      if (t[j] === 255) { t[j] = d; q[qt++] = j; }
    }
  }
  return t;
}

export function buildTables(): Tables {
  const twist = buildMoveTable('twist', N_TWIST);
  const flip = buildMoveTable('flip', N_FLIP);
  const frtobr = buildMoveTable('frtobr', N_FRTOBR);
  const urftodlf = buildMoveTable('urftodlf', N_URFTODLF);
  const urtodf = buildMoveTable('urtodf', N_URTODF);
  const urtoul = buildMoveTable('urtoul', N_URTOUL);
  const ubtodf = buildMoveTable('ubtodf', N_UBTODF);

  // Merge (URtoUL, UBtoDF) -> URtoDF. After phase 1 both are < 336 (the six
  // edges sit in the eight U/D positions); their position sets are disjoint
  // exactly when the merge is defined, and the merged URtoDF is < 20160.
  const merge = new Int32Array(336 * 336).fill(-1);
  const ea = new Array(12); const eb = new Array(12);
  for (let x = 0; x < 336; x++) {
    permSet(x, 0, 2, 12, ea);
    for (let y = 0; y < 336; y++) {
      permSet(y, 3, 5, 12, eb);
      const ep = new Array(12).fill(-1);
      let ok = true;
      for (let p = 0; p < 12; p++) {
        if (ea[p] <= 2) { if (ep[p] !== -1) ok = false; ep[p] = ea[p]; }
        if (eb[p] >= 3 && eb[p] <= 5) { if (ep[p] !== -1) ok = false; ep[p] = eb[p]; }
      }
      if (!ok) continue;
      const used = new Set<number>();
      for (let p = 0; p < 12; p++) if (ep[p] !== -1) used.add(ep[p]);
      const rest: number[] = [];
      for (let v = 0; v < 12; v++) if (!used.has(v)) rest.push(v);
      let ri = 0;
      for (let p = 0; p < 12; p++) if (ep[p] === -1) ep[p] = rest[ri++];
      merge[x * 336 + y] = permGet(ep, 0, 5);
    }
  }

  // Slice-edge permutation (0..23) under phase-2 moves, from the cubie model.
  // The identity has FRtoBR = 494*24 (slice edges in the slice, colex rank 494).
  const b2t = new Int8Array(N_SLICE2 * 18).fill(-1);
  for (let b = 0; b < N_SLICE2; b++) {
    for (const m of MOVES2) {
      const c = identity();
      permSet(494 * 24 + b, 8, 11, 12, c.ep);
      applyMove(c, m);
      const v = permGet(c.ep, 8, 11);
      b2t[b * 18 + m] = v % 24;
    }
  }

  const all18 = Array.from({ length: 18 }, (_, m) => m);
  // Phase-1 goal is (flip 0, twist 0, slice 494): the solved slice coordinate
  // is 494 in this (colex) ranking, so the BFS is rooted there, not at 0.
  const sliceFlip = buildPrune(N_FLIP * N_SLICE, all18, (i, m) => {
    const slice = i % N_SLICE;
    const fl = (i / N_SLICE) | 0;
    return flip[fl * 18 + m] * N_SLICE + ((frtobr[(slice * 24) * 18 + m] / 24) | 0);
  }, N_SLICE - 1);
  const sliceTwist = buildPrune(N_TWIST * N_SLICE, all18, (i, m) => {
    const slice = i % N_SLICE;
    const tw = (i / N_SLICE) | 0;
    return twist[tw * 18 + m] * N_SLICE + ((frtobr[(slice * 24) * 18 + m] / 24) | 0);
  }, N_SLICE - 1);
  const p2 = (coordTable: Int32Array) => buildPrune(N_URTODF * N_SLICE2 * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const t = (i / 2) | 0;
    const b = t % N_SLICE2;
    const cc = (t / N_SLICE2) | 0;
    return (coordTable[cc * 18 + m] * N_SLICE2 + b2t[b * 18 + m]) * 2 + (parity ^ ((m % 3) === 1 ? 0 : 1));
  });
  const p2df = p2(urtodf);
  const p2dlf = p2(urftodlf);
  return { twist, flip, frtobr, urftodlf, urtodf, urtoul, ubtodf, merge, sliceFlip, sliceTwist, p2df, p2dlf, b2t };
}

// ---------------------------------------------------------------- search
interface SearchState {
  T: Tables;
  nodes: number;
  nodeLimit: number;
  stop: boolean;
  best: number[] | null;
  bestLen: number;
  path: Int8Array;
}

function makeSearch(T: Tables, nodeLimit: number, maxLength: number): SearchState {
  return { T, nodes: 0, nodeLimit, stop: false, best: null, bestLen: maxLength + 1, path: new Int8Array(32) };
}

function dist1(S: SearchState, flip: number, twist: number, slice: number): number {
  const a = S.T.sliceFlip[flip * N_SLICE + slice];
  const b = S.T.sliceTwist[twist * N_SLICE + slice];
  return a > b ? a : b;
}

function dist2(S: SearchState, urtodf: number, urftodlf: number, b: number, parity: number): number {
  const a = S.T.p2df[(urtodf * N_SLICE2 + b) * 2 + parity];
  const c = S.T.p2dlf[(urftodlf * N_SLICE2 + b) * 2 + parity];
  return a > c ? a : c;
}

function phase2(S: SearchState, depth: number, togo: number, urtodf: number, urftodlf: number, b: number, parity: number, last: number): boolean {
  if (++S.nodes > S.nodeLimit) { S.stop = true; return false; }
  if (togo === 0) return dist2(S, urtodf, urftodlf, b, parity) === 0;
  if (dist2(S, urtodf, urftodlf, b, parity) > togo) return false;
  const T = S.T;
  for (const m of NEXT2[last]) {
    S.path[depth] = m;
    if (phase2(S, depth + 1, togo - 1, T.urtodf[urtodf * 18 + m], T.urftodlf[urftodlf * 18 + m], T.b2t[b * 18 + m], parity ^ ((m % 3) === 1 ? 0 : 1), (m / 3) | 0)) return true;
    if (S.stop) return false;
  }
  return false;
}

function tryPhase2(S: SearchState, d1: number, urftodlf: number, urtoul: number, ubtodf: number, frtobr: number, parity: number): void {
  if (urtoul >= 336 || ubtodf >= 336) return;
  const urtodf = S.T.merge[urtoul * 336 + ubtodf];
  if (urtodf < 0) return;
  const b = frtobr % N_SLICE2;
  const last = d1 === 0 ? 6 : (S.path[d1 - 1] / 3) | 0;
  const d2min = dist2(S, urtodf, urftodlf, b, parity);
  for (let d2 = d2min; d1 + d2 < S.bestLen; d2++) {
    if (phase2(S, d1, d2, urtodf, urftodlf, b, parity, last)) {
      S.best = Array.from(S.path.subarray(0, d1 + d2));
      S.bestLen = d1 + d2;
      return;
    }
    if (S.stop) return;
  }
}

function phase1(S: SearchState, depth: number, togo: number, flip: number, twist: number, frtobr: number, urftodlf: number, urtoul: number, ubtodf: number, parity: number, last: number): void {
  if (++S.nodes > S.nodeLimit) { S.stop = true; return; }
  if (togo === 0) {
    if (dist1(S, flip, twist, (frtobr / N_SLICE2) | 0) === 0 && (depth === 0 || !IN_MOVES2[S.path[depth - 1]])) {
      tryPhase2(S, depth, urftodlf, urtoul, ubtodf, frtobr, parity);
    }
    return;
  }
  if (dist1(S, flip, twist, (frtobr / N_SLICE2) | 0) > togo) return;
  const T = S.T;
  for (const m of NEXT1[last]) {
    S.path[depth] = m;
    const fr2 = T.frtobr[frtobr * 18 + m];
    phase1(S, depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], fr2, T.urftodlf[urftodlf * 18 + m], T.urtoul[urtoul * 18 + m], T.ubtodf[ubtodf * 18 + m], parity ^ ((m % 3) === 1 ? 0 : 1), (m / 3) | 0);
    if (S.stop) return;
  }
}

/** Stats from the most recent solveCube call (diagnostics only; main() ignores it). */
export const solveStats = { nodes: 0, stopped: false, bestLen: 0 };

/** Shortest solution found within maxLength moves and nodeLimit nodes, or null. */
export function solveCube(T: Tables, cube: Cubie, maxLength: number, nodeLimit: number, first = false): number[] | null {
  const S = makeSearch(T, nodeLimit, maxLength);
  const flip0 = flipGet(cube);
  const twist0 = twistGet(cube);
  const frtobr0 = permGet(cube.ep, 8, 11);
  const urftodlf0 = permGet(cube.cp, 0, 5);
  const urtoul0 = permGet(cube.ep, 0, 2);
  const ubtodf0 = permGet(cube.ep, 3, 5);
  const parity0 = cornerParity(cube);
  for (let d1 = 0; d1 < S.bestLen && !S.stop; d1++) {
    phase1(S, 0, d1, flip0, twist0, frtobr0, urftodlf0, urtoul0, ubtodf0, parity0, 6);
    if (first && S.best !== null) break;
  }
  solveStats.nodes = S.nodes;
  solveStats.stopped = S.stop;
  solveStats.bestLen = S.best === null ? 0 : S.best.length;
  return S.best;
}

// ---------------------------------------------------------------- driver
const MAX_LENGTH = 20;
// Node budgets (deterministic: the search never reads the clock). One forward
// and one inverse search per cube at 18M nodes each: ~21 s for a set here.
const NODE_BUDGET = 18000000;
const NODE_FALLBACK = 5000000;

/** The inverse cube: applying a cube then its inverse is the identity. */
function inverseCube(c: Cubie): Cubie {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}

/** Invert a move list: reverse the order, invert each move (quarter <-> counter, half stays). */
function invertMoves(moves: number[]): number[] {
  return moves.slice().reverse().map((m) => {
    const f = (m / 3) | 0; const p = m % 3;
    return f * 3 + (p === 1 ? 1 : 2 - p);
  });
}

/** Best solution for one cube: solve the cube and its inverse, keep the shorter. */
function solveOne(T: Tables, cube: Cubie): number[] | null {
  let best = solveCube(T, cube, MAX_LENGTH, NODE_BUDGET);
  const inv = solveCube(T, inverseCube(cube), MAX_LENGTH, NODE_BUDGET);
  if (inv !== null) {
    const back = invertMoves(inv);
    if (best === null || back.length < best.length) best = back;
  }
  if (best === null) best = solveCube(T, cube, 22, NODE_FALLBACK, true);
  return best;
}

function main(): void {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const T = buildTables();
  for (const id of readdirSync(I).sort()) {
    let moves: number[] | null = null;
    try {
      const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
      if (cube !== null) moves = solveOne(T, cube);
    } catch { moves = null; }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map((m) => MOVE_NAMES[m]).join(' ') + '\n');
  }
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();
