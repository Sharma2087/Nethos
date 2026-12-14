// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { FeatureView } from './index';
import { waves } from './dependency-order';
import type { Forecast } from './forecast';
import { forecastPopulation, populationOf, populationPace, type EstimateSummary } from './population';

/** One stable source group. Multi-membership is visible in each group but never added to project scope twice. */
export interface WorkGroup {
  id: string;
  name: string;
  features: FeatureView[];
  done: number;
  total: number;
  left: number;
  inFlight: number;
  estimates: EstimateSummary;
  forecast?: Forecast;
  forecastWhy?: string;
}

/** Unknown external scope is a blocker too; zero recorded tickets does not mean finished. */
export function externalDependency(features: FeatureView[], selectedIds: Set<string>): FeatureView | undefined {
  const byId = new Map(features.map((f) => [f.id, f]));
  for (const f of features) if (selectedIds.has(f.id) && (f.counts.remaining > 0 || (!f.hasStatus && f.lane !== 'done'))) {
    for (const dependency of f.dependsOn) {
      const target = byId.get(dependency.id);
      if (!selectedIds.has(dependency.id) && target && (target.counts.remaining > 0 || (!target.hasStatus && target.lane !== 'done'))) return target;
    }
  }
  return undefined;
}

export function groupWork(features: FeatureView[], days: number[], now: number): WorkGroup[] {
  const map = new Map<string, { id: string; name: string; features: FeatureView[] }>();
  for (const feature of features) {
    const memberships = feature.groups?.length ? feature.groups : [{ id: feature.areaId || `${feature.tracker}:area:${feature.area ?? ''}`, label: feature.area || 'No area' }];
    for (const membership of memberships) {
      const group = map.get(membership.id) ?? { id: membership.id, name: membership.label, features: [] };
      if (!group.features.some((f) => f.id === feature.id)) group.features.push(feature);
      map.set(group.id, group);
    }
  }
  return [...map.values()].map((group): WorkGroup => {
    const population = populationOf(group.features);
    const pace = populationPace(group.features, days, now);
    const members = new Set(group.features.map((f) => f.id));
    const outside = externalDependency(features, members);
    const open = group.features.filter(f => f.counts.remaining > 0 || (!f.hasStatus && f.lane !== 'done'));
    const unresolved = open.some(f => f.unresolvedDependencies?.length || f.dependencyLinksIncomplete || f.ticketOrderUnresolved) ||
      waves(open.map(f => ({id:f.id, depends:f.dependsOn.map(d => d.id)}))).size < open.length;
    const reason = unresolved ? 'Unresolved or circular dependencies make the group completion date uncertain.' : outside ? 'This group depends on unfinished work outside it. Throughput alone cannot give a start date.' : pace.reason;
    const forecast = reason ? undefined : forecastPopulation(pace);
    return { ...group, done: population.counts.done, total: population.counts.total - population.counts.dropped, left: population.counts.remaining, inFlight: group.features.filter((f) => f.lane === 'now').length, estimates: population.estimates, forecast, forecastWhy: reason || (!forecast && population.counts.remaining ? 'The completion range exceeds the supported simulation horizon.' : undefined) };
  }).sort((a, b) => Number(b.inFlight > 0) - Number(a.inFlight > 0) || b.left - a.left || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
