import { randomInt } from 'node:crypto';

import { expect } from 'vitest';

import { policyBody } from './policy-body-gen.ts';
import {
  RENDERERS,
  checkerView,
  differenceOf,
  type Mismatch,
  type Renderer,
} from './renderer-oracle.ts';

/**
 * The oracle property run (S1 reviews 5 and 6): on random policy bodies with no line marked
 * `ambiguous`, a renderer and the checks agree. Every unmarked body is held to the three
 * invariants; one whose sections pass the section checks (the five required `## ` sections in
 * order, none empty) also to the same `h2` sequence and the same tokens in the first `규칙`
 * section as `rulesHash` hashes.
 *
 * Runs: `DH_ORACLE_RUNS` (default 50,000, split over the oracle test files), seeds
 * `DH_ORACLE_SEED` (default 1) on up; `DH_ORACLE_SEED=random` (`pnpm oracle:random`) starts from
 * a random seed and prints it. A failure prints each failing seed;
 * `DH_ORACLE_SEED=<seed> DH_ORACLE_RUNS=1 pnpm vitest run test/checks/markdown-oracle` repeats
 * one.
 */
export const DEFAULT_RUNS = 50_000;
/** The test files the seeds are split over (`test/checks/markdown-oracle*.test.ts`). */
export const ORACLE_PARTS = 3;

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${name} must be an integer`);
  return value;
}

export function oracleSeeds(): { first: number; runs: number; random: boolean } {
  const runs = envNumber('DH_ORACLE_RUNS', DEFAULT_RUNS);
  if (process.env.DH_ORACLE_SEED === 'random') {
    // The generator folds a seed to 32 bits, so the run stays below 2^32 (review R7 nit).
    return { first: randomInt(1, 2 ** 32 - runs), runs, random: true };
  }
  return { first: envNumber('DH_ORACLE_SEED', 1), runs, random: false };
}

export interface OracleRun {
  readonly renderer: string;
  readonly unmarked: number;
  readonly judged: number;
  readonly mismatches: readonly Mismatch[];
}

/**
 * The property on seeds `first` to `first + runs - 1`: each body is generated and read by the
 * checks once, and every unmarked one is compared with each renderer.
 */
export function runOracle(
  renderers: readonly Renderer[],
  first: number,
  runs: number,
): OracleRun[] {
  const results = renderers.map(
    (renderer): { renderer: string; unmarked: number; judged: number; mismatches: Mismatch[] } => ({
      renderer: renderer.name,
      unmarked: 0,
      judged: 0,
      mismatches: [],
    }),
  );
  for (let seed = first; seed < first + runs; seed += 1) {
    const checks = checkerView(policyBody(seed));
    if (checks.marked) continue;
    renderers.forEach((renderer, index) => {
      const result = results[index];
      if (result === undefined) return;
      result.unmarked += 1;
      if (checks.passesSections) result.judged += 1;
      const mismatch = differenceOf(seed, checks, renderer);
      if (mismatch !== undefined) result.mismatches.push(mismatch);
    });
  }
  return results;
}

/**
 * Runs the property for every renderer on part `part` of `parts` of the seeds (one test file per
 * part, so that vitest runs the parts side by side) and fails with every failing seed.
 */
export function expectOracleAgrees(part = 0, parts = 1): void {
  const seeds = oracleSeeds();
  const size = Math.ceil(seeds.runs / parts);
  const first = seeds.first + part * size;
  const runs = Math.max(0, Math.min(size, seeds.runs - part * size));
  const range = `seeds ${String(first)}..${String(first + runs - 1)}`;
  if (seeds.random) process.stdout.write(`oracle: random ${range}\n`);
  for (const { renderer, unmarked, judged, mismatches } of runOracle(RENDERERS, first, runs)) {
    // Enough bodies fall inside the property for the run to mean something.
    expect(judged, `${renderer} ${range}`).toBeGreaterThanOrEqual(Math.floor(runs / 20));
    expect(
      mismatches.slice(0, 5),
      `${renderer}: ${String(mismatches.length)} of ${String(unmarked)} unmarked bodies (${String(
        judged,
      )} judged on tokens) differ in ${range}; seeds ${mismatches
        .map((m) => `${String(m.seed)}:${m.kinds.join('+')}`)
        .join(', ')}`,
    ).toEqual([]);
  }
}
