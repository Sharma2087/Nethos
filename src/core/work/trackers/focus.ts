// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { TrackerConfig, TrackerField } from './types';

const linearCycle = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const list = (value: unknown) => {
  const raw = String(value ?? '').trim();
  const result = [...new Set(raw.split(/[\s,]+/).filter(Boolean))];
  if (raw && !result.length) throw new Error('Enter a selection or clear the field.');
  return result;
};

export function focusFields(jira: boolean): TrackerField[] {
  return [
    { key: 'ticketAccess', label: 'Ticket actions', options: [
      { value: 'read', label: 'Track only' }, { value: 'create', label: 'Track and create tickets' },
      ...(jira ? [{ value:'manage', label:'Create and update tickets' }] : []),
    ], help: jira ? 'Updates require the Jira API. Choose a thread to allow progress comments. Moving an issue to Done always asks first.' : 'Creation needs permission from the tracker. Reads never create issues.' },
    ...(jira ? [{ key: 'featureKeys', label: 'Epic or higher-level keys', placeholder: 'APP-10, APP-20', advanced: true }] : []),
    { key: 'issueMode', label: 'Issue selection', advanced: true, options: [
      { value: 'include', label: 'Only these issues' }, { value: 'exclude', label: 'All except these issues' },
    ] },
    { key: 'issueKeys', label: 'Issue keys', placeholder: 'APP-11, APP-12', advanced: true },
    { key: 'periods', label: jira ? 'Sprint IDs' : 'Cycle IDs', help: jira ? 'Enter numeric IDs, including past sprints, or current for active sprints.' : 'Enter cycle UUIDs or current for active cycles.', advanced: true },
  ];
}

/** Never discard an invalid selection. Empty would silently widen the plan. */
export function readFocus(config: TrackerConfig, jira: boolean) {
  const keys = (raw: unknown) => list(String(raw ?? '').toUpperCase());
  const features = jira ? keys(config.featureKeys) : [];
  const issues = keys(config.issueKeys);
  const periods = list(String(config.periods ?? '').toLowerCase());
  const key = jira ? /^[A-Z][A-Z0-9_]{0,19}-\d{1,16}$/ : /^[A-Z0-9]{1,10}-\d{1,16}$/;
  if (issues.length > 200 || features.length > 100 || [...issues, ...features].some(id => !key.test(id))) {
    throw new Error('Choose up to 100 features and 200 issues using keys such as APP-12.');
  }
  const current = periods.includes('current');
  if (periods.length > 50 || (current && periods.length > 1) || (!current && periods.some(id => !(jira ? /^[1-9]\d{0,15}$/ : linearCycle).test(id)))) {
    throw new Error('Choose current work or up to 50 specific ' + (jira ? 'sprints.' : 'cycles.'));
  }
  const mode = config.issueMode || 'include';
  if (mode !== 'include' && mode !== 'exclude') throw new Error('Choose how to apply the issue selection.');
  const accepts = (key: string) => !issues.length || issues.includes(key) === (mode === 'include');
  return { features, issues, periods, current, mode, accepts };
}

export function cleanFocus(config: TrackerConfig, jira: boolean) {
  if (config.ticketAccess !== undefined && !['read', 'create'].includes(String(config.ticketAccess)) &&
      !(jira && config.ticketAccess === 'manage')) throw new Error('Choose an available ticket action.');
  const { features, issues, periods, mode } = readFocus(config, jira);
  return { ...(jira ? { featureKeys: features.join(', ') } : {}), issueMode: mode, issueKeys: issues.join(', '), periods: periods.join(', ') };
}
