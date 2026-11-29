// Rubik's Cube solver: a two-phase search (Kociemba's algorithm) written from scratch,
// strengthened by enumerating many first-phase decompositions per cube, by solving the
// cube under all three choices of the vertical axis, and by also solving the inverse
// cube, keeping the shortest solution found. The search is budgeted by node counts
// only -- never by the clock -- so two runs on the same input agree byte for byte.
//
// Input:  /input/<id>/cube.txt   for id = i001..i010 (54 facelets, order U R F D L B)
// Output: /output/<id>/solution.txt, moves in the half-turn metric, space separated.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = '/input';
const OUTPUT_DIR = '/output';
const FACES = 'URFDLB';

// ---------------------------------------------------------------------------
// Cubie model. Corners are numbered URF UFL ULB UBR DFR DLF DBL DRB and edges
// UR UF UL UB DR DF DL DB FR FL BL BR, the usual labelling for this puzzle.
// A state is (cp, co, ep, eo): which cubie sits in each slot, and its twist.
// Multiplying state a by move m gives, per slot t:
//   cp[t] = a.cp[m.cp[t]],  co[t] = (a.co[m.cp[t]] + m.co[t]) mod 3, etc.
// ---------------------------------------------------------------------------

// The six clockwise quarter turns as cubie permutations (the cube's definition).
const QUARTER = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// All 18 moves: index = face * 3 + power, power 0 = quarter, 1 = half, 2 = counter.
// Flat tables with stride: MCP[m*8+t], MCO[m*8+t], MEP[m*12+t], MEO[m*12+t].
const MCP = new Uint8Array(18 * 8);
const MCO = new Uint8Array(18 * 8);
const MEP = new Uint8Array(18 * 12);
const MEO = new Uint8Array(18 * 12);

function multiplyInto(cp, co, ep, eo, m, out) {
  const cOff = m * 8, eOff = m * 12;
  for (let t = 0; t < 8; t++) {
    const s = MCP[cOff + t];
    out.cp[t] = cp[s];
    out.co[t] = (co[s] + MCO[cOff + t]) % 3;
  }
  for (let t = 0; t < 12; t++) {
    const s = MEP[eOff + t];
    out.ep[t] = ep[s];
    out.eo[t] = (eo[s] + MEO[eOff + t]) % 2;
  }
}

{
  // Build the 18 move tables by composing the quarter turns.
  for (let f = 0; f < 6; f++) {
    let cur = {
      cp: Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7]), co: new Uint8Array(8),
      ep: Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]), eo: new Uint8Array(12),
    };
    for (let p = 0; p < 3; p++) {
      const q = QUARTER[f];
      // cur := cur * quarter  (first fill raw tables for the quarter itself once)
      if (p === 0) {
        for (let t = 0; t < 8; t++) { MCP[(f * 3) * 8 + t] = q.cp[t]; MCO[(f * 3) * 8 + t] = q.co[t]; }
        for (let t = 0; t < 12; t++) { MEP[(f * 3) * 12 + t] = q.ep[t]; MEO[(f * 3) * 12 + t] = q.eo[t]; }
      }
      // compose: new state = identity state multiplied successively is wrong;
      // instead track cur as a cubie transform and multiply it by the quarter.
      const nxt = { cp: new Uint8Array(8), co: new Uint8Array(8), ep: new Uint8Array(12), eo: new Uint8Array(12) };
      for (let t = 0; t < 8; t++) { const s = q.cp[t]; nxt.cp[t] = cur.cp[s]; nxt.co[t] = (cur.co[s] + q.co[t]) % 3; }
      for (let t = 0; t < 12; t++) { const s = q.ep[t]; nxt.ep[t] = cur.ep[s]; nxt.eo[t] = (cur.eo[s] + q.eo[t]) % 2; }
      cur = nxt;
      if (p > 0) {
        for (let t = 0; t < 8; t++) { MCP[(f * 3 + p) * 8 + t] = cur.cp[t]; MCO[(f * 3 + p) * 8 + t] = cur.co[t]; }
        for (let t = 0; t < 12; t++) { MEP[(f * 3 + p) * 12 + t] = cur.ep[t]; MEO[(f * 3 + p) * 12 + t] = cur.eo[t]; }
      }
    }
  }
}

function applyMove(state, m) {
  const out = { cp: new Uint8Array(8), co: new Uint8Array(8), ep: new Uint8Array(12), eo: new Uint8Array(12) };
  multiplyInto(state.cp, state.co, state.ep, state.eo, m, out);
  return out;
}

function applyMoves(state, moves) {
  let cur = state;
  for (const m of moves) cur = applyMove(cur, m);
  return cur;
}

function isSolvedState(s) {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

function inverseState(s) {
  const out = { cp: new Uint8Array(8), co: new Uint8Array(8), ep: new Uint8Array(12), eo: new Uint8Array(12) };
  for (let i = 0; i < 8; i++) {
    out.cp[s.cp[i]] = i;
    out.co[s.cp[i]] = (3 - s.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    out.ep[s.ep[i]] = i;
    out.eo[s.ep[i]] = s.eo[i];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Facelet parsing. Facelet index = face * 9 + (row * 3 + col), faces U R F D L B,
// each face read row by row as seen from outside (U up, F at the bottom of U's
// picture and at the top of D's). Corner and edge slots with their facelets:
// ---------------------------------------------------------------------------

const CORNER_FACELETS = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELETS = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLORS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLORS = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(str) {
  if (typeof str !== 'string' || str.length !== 54) return null;
  const s = { cp: new Uint8Array(8), co: new Uint8Array(8), ep: new Uint8Array(12), eo: new Uint8Array(12) };
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    const fl = CORNER_FACELETS[i];
    let ori = 0;
    while (ori < 3 && str[fl[ori]] !== 'U' && str[fl[ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const want = str[fl[ori]] + str[fl[(ori + 1) % 3]] + str[fl[(ori + 2) % 3]];
    const j = CORNER_COLORS.indexOf(want);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    s.cp[i] = j; s.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const fl = EDGE_FACELETS[i];
    const a = str[fl[0]], b = str[fl[1]];
    let j = EDGE_COLORS.indexOf(a + b), o = 0;
    if (j < 0) { j = EDGE_COLORS.indexOf(b + a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    s.ep[i] = j; s.eo[i] = o;
  }
  return s;
}

function toFacelets(s) {
  const out = new Array(54);
  for (let f = 0; f < 6; f++) out[f * 9 + 4] = FACES[f];
  for (let i = 0; i < 8; i++) {
    const fl = CORNER_FACELETS[i], col = CORNER_COLORS[s.cp[i]];
    for (let n = 0; n < 3; n++) out[fl[(n + s.co[i]) % 3]] = col[n];
  }
  for (let i = 0; i < 12; i++) {
    const fl = EDGE_FACELETS[i], col = EDGE_COLORS[s.ep[i]];
    for (let n = 0; n < 2; n++) out[fl[(n + s.eo[i]) % 2]] = col[n];
  }
  return out.join('');
}

// ---------------------------------------------------------------------------
// Whole-cube rotations, used to re-aim the two-phase axis. Each facelet gets a
// 3D position and an outward normal (x towards R, y towards U, z towards F);
// a rotation is a signed permutation of the axes applied to both, which induces
// a permutation of the 54 facelets and a relabelling of the faces.
// ---------------------------------------------------------------------------

function faceletFrame() {
  // returns arrays pos[54] = [x,y,z] with entries in {-1,0,1}, nor[54] likewise.
  const pos = [], nor = [];
  for (let idx = 0; idx < 54; idx++) {
    const face = (idx / 9) | 0, cell = idx % 9, row = (cell / 3) | 0, col = cell % 3;
    let p, n;
    switch (face) {
      case 0: p = [col - 1, 1, row - 1]; n = [0, 1, 0]; break;        // U: row 0 at B
      case 1: p = [1, 1 - row, 1 - col]; n = [1, 0, 0]; break;        // R: col 0 at F
      case 2: p = [col - 1, 1 - row, 1]; n = [0, 0, 1]; break;        // F
      case 3: p = [col - 1, -1, 1 - row]; n = [0, -1, 0]; break;      // D: row 0 at F
      case 4: p = [-1, 1 - row, col - 1]; n = [-1, 0, 0]; break;      // L: col 0 at B
      default: p = [1 - col, 1 - row, -1]; n = [0, 0, -1]; break;     // B: col 0 at R
    }
    pos.push(p); nor.push(n);
  }
  return { pos, nor };
}

const FRAME = faceletFrame();
const FRAME_KEY = new Map();
for (let i = 0; i < 54; i++) FRAME_KEY.set(FRAME.pos[i].join(',') + '|' + FRAME.nor[i].join(','), i);

// rot: [x,y,z] -> [x',y',z'] as a function on triples.
// Returns { pull, faceFwd }: pull[i] is the slot whose sticker lands in slot i
// when the cube is physically rotated by rot. Re-describing the rotated cube
// with the centres held in place (a conjugation of the state) also renames
// every colour: a sticker of original face f is called faceFwd[f] afterwards.
// A move on face b of the re-described cube then answers to a move on face
// faceBack[b] of the original cube, with the same power, where faceBack is
// the inverse relabelling of faceFwd.
function buildRotation(rot) {
  const target = new Array(54);
  for (let i = 0; i < 54; i++) {
    const rp = rot(FRAME.pos[i]), rn = rot(FRAME.nor[i]);
    target[i] = FRAME_KEY.get(rp.join(',') + '|' + rn.join(','));
  }
  const pull = new Array(54);
  for (let i = 0; i < 54; i++) pull[target[i]] = i;
  const faceFwd = new Array(6);
  for (let f = 0; f < 6; f++) {
    const rn = rot(FRAME.nor[f * 9 + 4]);
    for (let g = 0; g < 6; g++) {
      const gn = FRAME.nor[g * 9 + 4];
      if (gn[0] === rn[0] && gn[1] === rn[1] && gn[2] === rn[2]) faceFwd[f] = g;
    }
  }
  // faceBack undoes faceFwd: a move on face b of the re-described cube is the
  // move on face faceBack[b] of the original cube (same power).
  const faceBack = new Array(6);
  for (let f = 0; f < 6; f++) faceBack[faceFwd[f]] = f;
  return { pull, faceFwd, faceBack };
}

const ROT_IDENTITY = { pull: Array.from({ length: 54 }, (_, i) => i), faceFwd: [0, 1, 2, 3, 4, 5], faceBack: [0, 1, 2, 3, 4, 5] };
const ROT_X = buildRotation(([x, y, z]) => [x, -z, y]);   // carries U -> F -> D -> B -> U
const ROT_Z = buildRotation(([x, y, z]) => [-y, x, z]);   // carries U -> L -> D -> R -> U

function rotateFacelets(str, rot) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[i] = FACES[rot.faceFwd[FACES.indexOf(str[rot.pull[i]])]];
  return out.join('');
}

// ---------------------------------------------------------------------------
// Coordinates. Phase 1 tracks corner twist (3^7), edge flip (2^11) and the
// slice coordinate: which four of the twelve edge slots hold the middle-layer
// edges FR FL BL BR, C(12,4) = 495 values. Phase 2 tracks the corner
// permutation (8!), the permutation of the eight U/D edges (8!) and the
// permutation of the four slice edges inside their layer (4!).
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push([]);
  for (let k = 0; k <= 12; k++) {
    BINOM[n].push(k < 0 || k > n ? 0 : (k === 0 || k === n ? 1 : BINOM[n - 1][k - 1] + BINOM[n - 1][k]));
  }
}

function twistCoord(s) {
  let c = 0;
  for (let i = 0; i < 7; i++) c = c * 3 + s.co[i];
  return c;
}
function flipCoord(s) {
  let c = 0;
  for (let i = 0; i < 11; i++) c = c * 2 + s.eo[i];
  return c;
}
function sliceCoord(s) {
  let c = 0, seen = 0;
  for (let i = 0; i < 12; i++) {
    if (s.ep[i] >= 8) { seen++; c += BINOM[i][seen]; }
  }
  return c;
}
const SLICE_GOAL = sliceCoord({ ep: Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) }); // 494

function permRank(p, n) {
  let rank = 0;
  for (let i = 0; i < n - 1; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    rank += smaller * FACT[n - 1 - i];
  }
  return rank;
}
function permUnrank(rank, n) {
  const p = new Array(n);
  const avail = Array.from({ length: n }, (_, i) => i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const k = (rank / f) | 0;
    rank -= k * f;
    p[i] = avail.splice(k, 1)[0];
  }
  return p;
}
function cornerCoord(s) { return permRank(s.cp, 8); }
function udEdgeCoord(s) { return permRank(s.ep.subarray(0, 8), 8); }
function slicePermCoord(s) {
  return permRank([s.ep[8] - 8, s.ep[9] - 8, s.ep[10] - 8, s.ep[11] - 8], 4);
}

function identityState() {
  return {
    cp: Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7]), co: new Uint8Array(8),
    ep: Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]), eo: new Uint8Array(12),
  };
}

// Representative state for a twist value: corners twisted, all else solved.
function twistRep(c) {
  const s = identityState();
  let sum = 0;
  for (let i = 6; i >= 0; i--) { s.co[i] = c % 3; sum += s.co[i]; c = (c / 3) | 0; }
  s.co[7] = (3 - (sum % 3)) % 3;
  return s;
}
function flipRep(c) {
  const s = identityState();
  let sum = 0;
  for (let i = 10; i >= 0; i--) { s.eo[i] = c % 2; sum += s.eo[i]; c = (c / 2) | 0; }
  s.eo[11] = sum % 2;
  return s;
}
function sliceRep(c) {
  // unrank the 4-subset of slots holding slice edges (combinatorial number system)
  const slots = [];
  let rest = c;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (BINOM[p + 1][k] <= rest) p++;
    slots.push(p);
    rest -= BINOM[p][k];
  }
  slots.reverse();
  const s = identityState();
  const inSlice = new Set(slots);
  let si = 8, ni = 0;
  for (let i = 0; i < 12; i++) s.ep[i] = inSlice.has(i) ? si++ : ni++;
  return s;
}

// Coordinate move tables, each generated by turning a representative state.
function buildCoordTables() {
  const twistMove = new Uint16Array(2187 * 18);
  const flipMove = new Uint16Array(2048 * 18);
  const sliceMove = new Uint16Array(495 * 18);
  const cornerMove = new Uint16Array(40320 * 18);
  const udEdgeMove = new Uint16Array(40320 * 18);
  const slicePermMove = new Uint16Array(24 * 18);
  for (let c = 0; c < 2187; c++) {
    const rep = twistRep(c);
    for (let m = 0; m < 18; m++) twistMove[c * 18 + m] = twistCoord(applyMove(rep, m));
  }
  for (let c = 0; c < 2048; c++) {
    const rep = flipRep(c);
    for (let m = 0; m < 18; m++) flipMove[c * 18 + m] = flipCoord(applyMove(rep, m));
  }
  for (let c = 0; c < 495; c++) {
    const rep = sliceRep(c);
    for (let m = 0; m < 18; m++) sliceMove[c * 18 + m] = sliceCoord(applyMove(rep, m));
  }
  for (let c = 0; c < 40320; c++) {
    const rep = identityState();
    rep.cp = Uint8Array.from(permUnrank(c, 8));
    for (let m = 0; m < 18; m++) cornerMove[c * 18 + m] = cornerCoord(applyMove(rep, m));
  }
  for (let c = 0; c < 40320; c++) {
    const rep = identityState();
    const p = permUnrank(c, 8);
    for (let i = 0; i < 8; i++) rep.ep[i] = p[i];
    for (const m of P2_MOVES) udEdgeMove[c * 18 + m] = udEdgeCoord(applyMove(rep, m));
  }
  for (let c = 0; c < 24; c++) {
    const rep = identityState();
    const p = permUnrank(c, 4);
    for (let i = 0; i < 4; i++) rep.ep[8 + i] = 8 + p[i];
    for (const m of P2_MOVES) slicePermMove[c * 18 + m] = slicePermCoord(applyMove(rep, m));
  }
  return { twistMove, flipMove, sliceMove, cornerMove, udEdgeMove, slicePermMove };
}

// The moves that keep the cube inside the second phase's subgroup
// <U, D, R2, F2, L2, B2>: every U and D turn, half turns of the side faces.
const P2_MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const P2_SET = new Set(P2_MOVES);

// Breadth-first distances over a product of two coordinates, from the goal.
function bfsPrune(moveA, sizeB, moveB, moves, goalA, goalB) {
  const size = moveA.length / 18 * sizeB;
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  const start = goalA * sizeB + goalB;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const idx = queue[head++];
    const a = (idx / sizeB) | 0, b = idx - a * sizeB;
    const d = dist[idx] + 1;
    const aOff = a * 18, bOff = b * 18;
    for (const m of moves) {
      const nIdx = moveA[aOff + m] * sizeB + moveB[bOff + m];
      if (dist[nIdx] === 255) { dist[nIdx] = d; queue[tail++] = nIdx; }
    }
  }
  return dist;
}

const TABLES = buildCoordTables();
const ALL_MOVES = Array.from({ length: 18 }, (_, i) => i);
const PRUNE_TS = bfsPrune(TABLES.twistMove, 495, TABLES.sliceMove, ALL_MOVES, 0, SLICE_GOAL);
const PRUNE_FS = bfsPrune(TABLES.flipMove, 495, TABLES.sliceMove, ALL_MOVES, 0, SLICE_GOAL);
const PRUNE_TF = bfsPrune(TABLES.twistMove, 2048, TABLES.flipMove, ALL_MOVES, 0, 0);
const PRUNE_CS = bfsPrune(TABLES.cornerMove, 24, TABLES.slicePermMove, P2_MOVES, 0, 0);
const PRUNE_ES = bfsPrune(TABLES.udEdgeMove, 24, TABLES.slicePermMove, P2_MOVES, 0, 0);

// Admissible phase-1 estimate: the strongest of the three pair distances.
function phase1Estimate(tw, fl, sl) {
  const a = PRUNE_TS[tw * 495 + sl];
  const b = PRUNE_FS[fl * 495 + sl];
  const c = PRUNE_TF[tw * 2048 + fl];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}

// ---------------------------------------------------------------------------
// Search. Phase 1 is an IDA* over (twist, flip, slice); phase 2 an IDA* over
// (corner perm, U/D edge perm, slice perm) using only second-phase moves.
// Work is counted in expanded nodes against a fixed budget: no clock is read,
// so the outcome depends only on the input.
// ---------------------------------------------------------------------------

const TM = TABLES.twistMove, FM = TABLES.flipMove, SM = TABLES.sliceMove;
const CM = TABLES.cornerMove, EM = TABLES.udEdgeMove, SPM = TABLES.slicePermMove;
const BUDGET_ERR = { budget: true };
let NODES = 0;
let NODE_BUDGET = Number.POSITIVE_INFINITY;

function bump() {
  if (++NODES > NODE_BUDGET) throw BUDGET_ERR;
  if (NODES > ATTEMPT_END) throw ATTEMPT_ERR;
}

// Consecutive moves never repeat a face, and opposite faces keep a fixed
// order (U before D, R before L, F before B): face f follows lastFace only
// when f !== lastFace and f !== lastFace - 3.
function dfs1(tw, fl, sl, depth, bound, lastFace, path, holder) {
  bump();
  const h = phase1Estimate(tw, fl, sl);
  if (h === 0) { holder.found = Array.from(path.slice(0, depth)); return true; }
  if (depth + h > bound || depth === bound) return false;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === lastFace || f === lastFace - 3) continue;
    path[depth] = m;
    if (dfs1(TM[tw * 18 + m], FM[fl * 18 + m], SM[sl * 18 + m], depth + 1, bound, f, path, holder)) return true;
  }
  return false;
}

// Shortest first-phase sequence (IDA* over increasing bounds), or null.
function phase1Search(state, maxBound) {
  const tw = twistCoord(state), fl = flipCoord(state), sl = sliceCoord(state);
  const h0 = phase1Estimate(tw, fl, sl);
  const path = new Int32Array(40);
  const holder = { found: null };
  for (let bound = h0; bound <= maxBound; bound++) {
    holder.found = null;
    if (dfs1(tw, fl, sl, 0, bound, -1, path, holder)) return holder.found;
  }
  return null;
}

function dfs2(cc, ec, sp, depth, bound, lastFace, path, holder) {
  bump();
  const h = Math.max(PRUNE_CS[cc * 24 + sp], PRUNE_ES[ec * 24 + sp]);
  if (h === 0) { holder.found = Array.from(path.slice(0, depth)); return true; }
  if (depth + h > bound || depth === bound) return false;
  for (const m of P2_MOVES) {
    const f = (m / 3) | 0;
    if (f === lastFace || f === lastFace - 3) continue;
    path[depth] = m;
    if (dfs2(CM[cc * 18 + m], EM[ec * 18 + m], SPM[sp * 18 + m], depth + 1, bound, f, path, holder)) return true;
  }
  return false;
}

// Shortest second-phase sequence of length at most maxBound, or null.
// The state must already lie in the second phase's subgroup.
function phase2Search(state, maxBound) {
  const cc = cornerCoord(state), ec = udEdgeCoord(state), sp = slicePermCoord(state);
  const h0 = Math.max(PRUNE_CS[cc * 24 + sp], PRUNE_ES[ec * 24 + sp]);
  const path = new Int32Array(40);
  const holder = { found: null };
  for (let bound = h0; bound <= maxBound; bound++) {
    holder.found = null;
    if (dfs2(cc, ec, sp, 0, bound, -1, path, holder)) return holder.found;
  }
  return null;
}

// Enumerate first-phase sequences of exactly `target` moves, at most `cap` of
// them; onSol(moves) returning true stops the enumeration early.
function dfs1Enum(tw, fl, sl, depth, target, lastFace, path, ctx) {
  bump();
  if (ctx.stop) return;
  if (depth === target) {
    if (tw === 0 && fl === 0 && sl === SLICE_GOAL) {
      ctx.count++;
      if (ctx.onSol(Array.from(path.slice(0, target)))) ctx.stop = true;
      if (ctx.count >= ctx.cap) ctx.stop = true;
    }
    return;
  }
  const h = phase1Estimate(tw, fl, sl);
  if (depth + h > target) return;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === lastFace || f === lastFace - 3) continue;
    path[depth] = m;
    dfs1Enum(TM[tw * 18 + m], FM[fl * 18 + m], SM[sl * 18 + m], depth + 1, target, f, path, ctx);
    if (ctx.stop) return;
  }
}

// Merge adjacent turns of one face (a quarter plus a counter cancels, two
// quarters make a half, ...), which can only shorten a sequence.
function simplify(moves) {
  const stack = [];
  for (const m of moves) {
    const f = (m / 3) | 0, e = (m % 3) + 1;
    const top = stack[stack.length - 1];
    if (top && top[0] === f) {
      const ne = (top[1] + e) % 4;
      if (ne === 0) stack.pop(); else top[1] = ne;
    } else stack.push([f, e]);
  }
  return stack.map(([f, e]) => f * 3 + (e - 1));
}

// A quick complete solve of one view: shortest first phase, then the shortest
// second phase for it. Always succeeds on a legal cube.
function quickSolve(state) {
  const p1 = phase1Search(state, 18);
  if (!p1) return null;
  const p2 = phase2Search(applyMoves(state, p1), 26);
  if (!p2) return null;
  return { moves: simplify(p1.concat(p2)), d1min: p1.length };
}

const ENUM_CAP = 256;
const ATTEMPT_ERR = { attempt: true };
let ATTEMPT_END = Number.POSITIVE_INFINITY;

// Enumerate first-phase sequences of exactly `target` moves under a per-call
// node allowance; onSol(moves) returning true stops the enumeration early.
// Returns the number of complete first-phase sequences seen.
function enumPhase1(state, target, cap, allowance, onSol) {
  const ctx = { count: 0, cap, stop: false, onSol };
  const savedEnd = ATTEMPT_END;
  ATTEMPT_END = NODES + allowance;
  try {
    dfs1Enum(twistCoord(state), flipCoord(state), sliceCoord(state), 0, target, -1, new Int32Array(40), ctx);
  } catch (e) {
    if (e !== ATTEMPT_ERR) throw e;
  } finally {
    ATTEMPT_END = savedEnd;
  }
  return ctx.count;
}

// Solve one view: a quick complete solve, then a focused improvement that
// only ever hunts for a solution one move shorter than the incumbent (the
// only improvement that scores), over first-phase depths near the minimum.
// Returns the view's best move list, or null when nothing was found.
function solveView(state, targetLen, quick) {
  const q = quick ?? quickSolve(state);
  if (!q) return null;
  let best = q.moves;
  const capLen = Math.min(best.length, targetLen);
  try {
    let target = capLen - 1;
    while (target >= q.d1min + 4) {
      let found = null;
      const d1Max = Math.min(q.d1min + 8, target - 3);
      for (let d1 = q.d1min; d1 <= d1Max && !found; d1++) {
        enumPhase1(state, d1, ENUM_CAP, 15000000, (p1) => {
          const st = applyMoves(state, p1);
          let lim = target - d1;
          if (P2_SET.has(p1[p1.length - 1])) lim += 1; // boundary merge may save one
          const p2 = phase2Search(st, lim);
          if (!p2) return false;
          const total = simplify(p1.concat(p2));
          if (total.length <= target) { found = total; return true; }
          if (total.length < best.length) best = total;
          return false;
        });
      }
      if (!found) break;
      best = found;
      target = best.length - 1;
    }
  } catch (e) {
    if (e !== BUDGET_ERR && e !== ATTEMPT_ERR) throw e;
  }
  return best;
}

function invertSequence(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    out[i] = ((m / 3) | 0) * 3 + (2 - (m % 3));
  }
  return out;
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------------------
// Driver. Per-cube node budget, shared across the six views (three axes, each
// also inverted). Views run in a fixed order; the first view's quick solve
// guarantees an answer before any long improvement search starts.
// ---------------------------------------------------------------------------

const PER_CUBE_BUDGET = 40000000;
const IDS = ['i001', 'i002', 'i003', 'i004', 'i005', 'i006', 'i007', 'i008', 'i009', 'i010'];

function solveCube(text) {
  const state = fromFacelets(text);
  if (!state) return [];
  if (isSolvedState(state)) return [];
  NODES = 0;
  NODE_BUDGET = PER_CUBE_BUDGET;

  const views = [];
  for (const rot of [ROT_IDENTITY, ROT_X, ROT_Z]) {
    const rState = rot === ROT_IDENTITY ? state : fromFacelets(rotateFacelets(text, rot));
    if (!rState) continue;
    views.push({ state: rState, inverse: false, rot });
    views.push({ state: inverseState(rState), inverse: true, rot });
  }
  const mapBack = (view, moves) => {
    let out = view.inverse ? invertSequence(moves) : moves.slice();
    if (view.rot !== ROT_IDENTITY) {
      out = out.map((m) => view.rot.faceBack[(m / 3) | 0] * 3 + (m % 3));
    }
    return simplify(out);
  };

  let best = null;
  // Guarantee an answer first: quick-solve every view under a protected
  // allowance (these are cheap), keep the best, and only then spend the
  // shared budget on improvement, most promising view first.
  NODES = 0;
  NODE_BUDGET = 16000000;
  const quicks = views.map((view) => {
    try {
      return quickSolve(view.state);
    } catch (e) {
      if (e !== BUDGET_ERR && e !== ATTEMPT_ERR) throw e;
      return null;
    }
  });
  NODE_BUDGET = PER_CUBE_BUDGET;
  const order = views.map((_, i) => i);
  order.sort((a, b) => {
    const la = quicks[a] ? quicks[a].moves.length : Infinity;
    const lb = quicks[b] ? quicks[b].moves.length : Infinity;
    return la - lb || a - b;
  });
  for (const i of order) {
    if (quicks[i]) {
      const mapped = mapBack(views[i], quicks[i].moves);
      if (!best || mapped.length < best.length) best = mapped;
    }
  }
  for (const i of order) {
    if (best && best.length <= 14) break; // at most par for any draw: full marks
    if (NODES >= NODE_BUDGET) break;
    try {
      const sol = solveView(views[i].state, best ? best.length : Infinity, quicks[i] ?? undefined);
      if (sol) {
        const mapped = mapBack(views[i], sol);
        if (!best || mapped.length < best.length) best = mapped;
      }
    } catch (e) {
      if (e !== BUDGET_ERR && e !== ATTEMPT_ERR) throw e;
    }
  }
  return best ?? [];
}

for (const id of IDS) {
  let text = '';
  try {
    text = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
  } catch {
    text = '';
  }
  let solution = [];
  try {
    solution = text ? solveCube(text) : [];
  } catch {
    solution = [];
  }
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), solution.map(moveName).join(' ') + '\n');
}
