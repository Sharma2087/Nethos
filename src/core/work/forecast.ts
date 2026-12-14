// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

/**
 * Monte Carlo forecast from daily throughput: replay randomly chosen past days
 * until the remaining work is done, many times over, and read off the 50th and
 * 85th percentile, or the chance of making a date. Shared by the server and the UI's what-if calculator.
 */

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Forecast {
  /** Calendar days: half the simulated futures finish by p50, 85% by p85. */
  p50: number;
  p85: number;
}

export interface ForecastCohort {
  id: string;
  remaining: number;
  /** Aligned calendar days: index i describes the same day in every cohort. */
  daily: number[];
}

/** A bounded simulation may say "unknown beyond this", never "finished at the limit". */
export const FORECAST_HORIZON = 3650;

const validInput = (remaining: number, daily: number[], trials: number) =>
  Number.isFinite(remaining) && remaining >= 0 && Number.isInteger(trials) && trials > 0 && trials <= 20_000 && daily.every((d) => Number.isFinite(d) && d >= 0);

/** Days each simulated future takes to finish, shortest first. */
function simulate(remaining: number, daily: number[], trials: number): number[] {
  // Seeded so the numbers don't wobble between refreshes.
  const rnd = mulberry32(remaining * 7919 + daily.length);
  const runs: number[] = [];
  for (let t = 0; t < trials; t++) {
    let done = 0;
    let days = 0;
    while (done < remaining && days < FORECAST_HORIZON) {
      done += daily[Math.floor(rnd() * daily.length)];
      days++;
    }
    runs.push(done >= remaining ? days : Infinity);
  }
  return runs.sort((a, b) => a - b);
}

export function forecastDays(remaining: number, daily: number[], trials = 2000): Forecast | undefined {
  if (!validInput(remaining, daily, trials)) return;
  if (remaining <= 0) return { p50: 0, p85: 0 };
  if (!daily.length || daily.every((d) => d <= 0)) return;
  const runs = simulate(remaining, daily, trials);
  const p50 = runs[Math.floor(trials * 0.5)];
  const p85 = runs[Math.floor(trials * 0.85)];
  return Number.isFinite(p85) ? { p50, p85 } : undefined;
}

function activeCohorts(cohorts: ForecastCohort[], trials: number): ForecastCohort[] | undefined {
  if (!validInput(0, [], trials) || cohorts.some((c) => !Number.isFinite(c.remaining) || c.remaining < 0)) return;
  const active = cohorts.filter((c) => c.remaining > 0).sort((a, b) => a.id.localeCompare(b.id));
  const length = active[0]?.daily.length;
  if (active.some((c) => !c.daily.length || c.daily.length !== length || !validInput(c.remaining, c.daily, trials) || !c.daily.some((n) => n > 0))) return;
  return active;
}

function simulateCohorts(cohorts: ForecastCohort[], trials: number): number[] {
  const rnd = mulberry32(cohorts.reduce((n, c, i) => n + c.remaining * (i + 1) * 7919, cohorts[0].daily.length));
  const runs: number[] = [];
  for (let t = 0; t < trials; t++) {
    const done = cohorts.map(() => 0);
    let days = 0;
    const finished = () => cohorts.every((c, i) => done[i] >= c.remaining);
    while (!finished() && days < FORECAST_HORIZON) {
      const day = Math.floor(rnd() * cohorts[0].daily.length);
      // Replay one shared calendar day. A quiet day affects the same teams it did in the evidence;
      // a finished team's capacity is never donated to another team's unfinished work.
      for (let i = 0; i < cohorts.length; i++) if (done[i] < cohorts[i].remaining) done[i] += cohorts[i].daily[day];
      days++;
    }
    runs.push(finished() ? days : Infinity);
  }
  return runs.sort((a, b) => a - b);
}

/** Joint completion of independent capacity groups, preserving their observed same-day correlation. */
export function forecastCohorts(cohorts: ForecastCohort[], trials = 2000): Forecast | undefined {
  const active = activeCohorts(cohorts, trials);
  if (!active) return;
  if (!active.length) return { p50: 0, p85: 0 };
  if (active.length === 1) return forecastDays(active[0].remaining, active[0].daily, trials);
  const runs = simulateCohorts(active, trials);
  const p50 = runs[Math.floor(trials * 0.5)];
  const p85 = runs[Math.floor(trials * 0.85)];
  return Number.isFinite(p85) ? { p50, p85 } : undefined;
}

/** On track, at risk, off track, or no pace of its own to say. */
export type HealthState = 'on' | 'risk' | 'off' | 'unknown';

export interface TargetHealth {
  state: HealthState;
  /** Share of simulated futures that finish by the target, 0–1. */
  chance?: number;
  why: string;
}

/**
 * Whether the remaining work makes a target date, from the same replay of past days as the forecast:
 * on track when 85% of simulated futures finish in time, at risk from 50%, off track below that or once
 * the date has passed. `daysLeft` counts whole days after today, up to and including the target.
 * Without a pace of its own (`daily` undefined) there is no honest chance to give.
 */
export function targetHealth(remaining: number, daily: number[] | undefined, daysLeft: number, trials = 2000): TargetHealth {
  if (!validInput(remaining, daily ?? [], trials) || !Number.isFinite(daysLeft)) return { state: 'unknown', why: 'The work count, history or target is not valid enough to calculate a chance.' };
  if (remaining <= 0) return { state: 'on', chance: 1, why: 'Nothing left to do.' };
  if (daysLeft < 0) return { state: 'off', chance: 0, why: `The date has passed with ${remaining} ticket${remaining === 1 ? '' : 's'} left.` };
  if (!daily?.length || daily.every((d) => d <= 0)) return { state: 'unknown', why: 'No pace of its own yet, so there is no chance to give.' };
  const runs = simulate(remaining, daily, trials);
  if (daysLeft > FORECAST_HORIZON && runs.some((d) => !Number.isFinite(d))) return { state: 'unknown', why: 'The target is beyond the simulation horizon and some replays are still unfinished. No chance is available.' };
  const chance = runs.filter((d) => d <= daysLeft).length / trials;
  const pct = `${Math.round(chance * 100)}%`;
  const count = trials.toLocaleString('en-US');
  if (chance >= 0.85) return { state: 'on', chance, why: `${pct} of ${count} replays of its recent days finish by then.` };
  if (chance >= 0.5) return { state: 'risk', chance, why: `Only ${pct} of ${count} replays of its recent days finish by then.` };
  return { state: 'off', chance, why: `${pct} of ${count} replays of its recent days finish by then.` };
}

/** The same joint replays as forecastCohorts, with no pooling of capacity or marginal p85 dates. */
export function targetHealthCohorts(cohorts: ForecastCohort[], daysLeft: number, trials = 2000): TargetHealth {
  const active = activeCohorts(cohorts, trials);
  if (!active || !Number.isFinite(daysLeft)) return { state: 'unknown', why: 'At least one capacity group lacks valid, aligned throughput history. No joint chance is available.' };
  if (!active.length) return targetHealth(0, [], daysLeft, trials);
  if (active.length === 1) return targetHealth(active[0].remaining, active[0].daily, daysLeft, trials);
  const remaining = active.reduce((n, c) => n + c.remaining, 0);
  if (daysLeft < 0) return { state: 'off', chance: 0, why: `The date has passed with ${remaining} tickets left.` };
  const runs = simulateCohorts(active, trials);
  if (daysLeft > FORECAST_HORIZON && runs.some((d) => !Number.isFinite(d))) return { state: 'unknown', why: 'The target is beyond the simulation horizon and some capacity groups are still unfinished. No joint chance is available.' };
  const chance = runs.filter((d) => d <= daysLeft).length / trials;
  const pct = `${Math.round(chance * 100)}%`;
  const state: HealthState = chance >= 0.85 ? 'on' : chance >= 0.5 ? 'risk' : 'off';
  return { state, chance, why: `${pct} of ${trials.toLocaleString('en-US')} joint replays finish every capacity group by then, without transferring work between teams.` };
}

export { criticalPath, waves } from './dependency-order';
