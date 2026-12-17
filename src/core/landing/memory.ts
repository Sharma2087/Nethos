// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../settings';
import type { Project } from '../types';
import { healthRoutes } from '../health/routes';
import { forgeTargets } from './gitlab';
import { sameSource } from './source';
import {
  currentObservation,
  needsBaseReview,
  reviewApplies,
  sameInputs,
  threadAdviceExpired,
  withManualFinding,
  handoff,
} from './progress';
import type { LandingView } from './store';

export function landingFile(dir: string, id: string) {
  return path.join(dir, 'projects', createHash('sha256').update(JSON.stringify(id)).digest('hex') + '.json');
}

/** A check-in reads the saved observation. It never contacts the forge or starts a check. */
export function landingBrief(
  project: Project,
  dir = path.join(DATA_DIR, 'landing'),
  now = Date.now(),
  branch?: string,
) {
  try {
    const state = JSON.parse(readFileSync(landingFile(dir, project.id), 'utf8')) as LandingView;
    if (!state.policy.share) return;
    const o = state.observed && withManualFinding(state.observed, state.checks ?? []);
    if (needsBaseReview(state.policy, o, project.baseBranch)) return;
    const goal = state.policy.goal ? 'Landing goal · ' + state.policy.goal : undefined;
    // Undefined is an explicit project-wide Ask. Unidentified or unrelated lanes get the objective only.
    if (branch !== undefined && !state.policy.order.includes(branch)) return goal;
    const parts = [goal || 'Landing goal · Unspecified', 'Order · ' + state.policy.order.join(' → ')];
    const target = state.policy.forge && forgeTargets(project).find(t => t.key === state.policy.forge)?.target;
    if (
      o &&
      !state.error &&
      (!state.policy.forge || target && sameSource(state.source, healthRoutes.route(project, target))) &&
      !threadAdviceExpired(o, now) &&
      currentObservation(o, state.policy, now) &&
      sameInputs(project, o)
    ) {
      const lane = branch && handoff(o, branch);
      if (lane) parts.push(lane);
      parts.push('Observed ' + new Date(o.at).toISOString() + ' · ' + o.next);
      if (state.review && reviewApplies(o, state.checks ?? [], state.review))
        parts.push('Review note from ' + new Date(state.review.at).toISOString() + ' · ' + state.review.note);
    } else parts.push('Current landing checks need refreshing.');
    return parts.join('\n').slice(0, 2400);
  } catch {
    return;
  }
}
