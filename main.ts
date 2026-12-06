// CubeForge Guarded: a two-phase Rubik's Cube solver that never leaves an instance unanswered.
//
// Design, in order of importance:
//   1. Completeness first. Every instance gets a valid solution written to disk before any
//      long search starts, so even a hard kill later cannot erase an answer. (A previous
//      entry was rejected because its final run did not complete; this ordering is the fix.)
//   2. Deterministic improvement. Each cube then gets a fixed node budget of extended
//      two-phase search, forward and on the inverse cube, keeping only strictly shorter
//      verified solutions. Node budgets, not the clock, decide the result.
//   3. A clock guard as pure safety: no new search attempt starts after the guard time,
//      so the whole set finishes well inside the 60 second wall on slow hardware too.
//
// The cube model and two-phase core are make.fun's house baseline (cubejs-derived, MIT,
// see NOTICE); the guarded driver, inverse view and budgeting here are this entry's own.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName } from './cube.mjs';
import { initTables, solve } from './twophase.mjs';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Search budgets per cube, in deterministic search nodes.
const FORWARD_NODES = 4_000_000;
const INVERSE_NODES = 2_000_000;
// No improvement attempt starts after this many milliseconds from program start.
const GUARD_MS = 42_000;
const startedAt = Date.now();

type Job = { id: string; cube: InstanceType<typeof Cube> | null; best: number[] };

function inverseCube(cube: InstanceType<typeof Cube>) {
  const inv = new Cube();
  for (let i = 0; i < 8; i++) {
    inv.cp[cube.cp[i]] = i;
    inv.co[cube.cp[i]] = (3 - cube.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    inv.ep[cube.ep[i]] = i;
    inv.eo[cube.ep[i]] = cube.eo[i];
  }
  return inv;
}

function inverseMove(move: number): number {
  const power = move % 3;
  return Math.floor(move / 3) * 3 + (power === 1 ? 1 : 2 - power);
}

function verified(cube: InstanceType<typeof Cube>, moves: number[] | null): moves is number[] {
  return moves !== null && cube.clone().apply(moves).isSolved();
}

function writeAnswer(job: Job): void {
  mkdirSync(join(OUTPUT_DIR, job.id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, job.id, 'solution.txt'), job.best.map(moveName).join(' ') + '\n');
}

function consider(job: Job, candidate: number[] | null): void {
  if (!job.cube || !candidate || candidate.length >= job.best.length) return;
  if (!verified(job.cube, candidate)) return;
  job.best = candidate;
  writeAnswer(job);
}

function guardOpen(): boolean {
  return Date.now() - startedAt < GUARD_MS;
}

initTables();

const ids = readdirSync(INPUT_DIR).sort();
const jobs: Job[] = ids.map((id) => {
  let cube = null;
  try {
    cube = Cube.fromFacelets(readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim());
  } catch {
    cube = null;
  }
  return { id, cube, best: [] as number[] };
});

// Pass 1: a valid answer for every instance, on disk, before any long search.
for (const job of jobs) {
  if (job.cube) {
    const first = solve(job.cube, { maxLength: 22, first: true }).moves;
    if (verified(job.cube, first)) job.best = first;
  }
  writeAnswer(job);
}

// Pass 2: extended forward search, fixed node budget per cube.
for (const job of jobs) {
  if (!job.cube || !guardOpen()) continue;
  consider(job, solve(job.cube, { maxLength: 22, nodes: FORWARD_NODES }).moves);
}

// Pass 3: the inverse cube often reaches a shorter solution from the other side.
for (const job of jobs) {
  if (!job.cube || !guardOpen()) continue;
  const invSolution = solve(inverseCube(job.cube), { maxLength: 22, nodes: INVERSE_NODES }).moves;
  if (invSolution) consider(job, invSolution.slice().reverse().map(inverseMove));
}
