// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { estimateCoverage } from '../../src/core/work/estimate-coverage';
import type { FeatureView, TicketView } from './api';
import { populationOf, ticketIdentity } from '../../src/core/work/population';

export function featureProgress(feature: Pick<FeatureView, 'id' | 'tracker' | 'tickets' | 'hasStatus' | 'capacityGroup'>) {
  const { items } = populationOf([feature]);
  const counted = items.map(({ ticket }) => ticket as TicketView);
  const included = new Set(counted.map((ticket) => ticketIdentity(feature.tracker, ticket)));
  const excluded = feature.tickets.filter((ticket) => {
    const identity = ticketIdentity(feature.tracker, ticket);
    if (included.has(identity)) return false;
    included.add(identity);
    return true;
  });
  return { counted, excluded, ...estimateCoverage(items) };
}
