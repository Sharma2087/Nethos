// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { object } from '../widget-sources/provider-schema';
import type { ActivityEvent, ActivityFilter } from '../widget-sources/activity';
import { HubError, type Connection } from './types';

function address(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(address).join(', ');
  if (!object(value)) return '';
  const email = value.email ?? value.address;
  return [typeof value.name === 'string' && value.name, typeof email === 'string' && '<' + email + '>'].filter(Boolean).join(' ');
}

// Fixed MCP arguments are never widened by widget filters. Results are a sample
// unless a dedicated adapter can verify pagination and coverage.
export function savedMessages(payload: unknown, filter: ActivityFilter, row: Connection): ActivityEvent[] {
  const failed = new HubError('Choose a read that returns individual messages with IDs and dates in Connected tools.');
  if (/thread/i.test(row.tool)) throw failed;
  const data = object(payload) && object(payload.slack_data) ? payload.slack_data : payload;
  if (object(data) && (data.error || data.ok === false)) throw failed;
  const rows = Array.isArray(data) ? data : object(data) ? data.emails ?? data.messages ?? data.items : undefined;
  if (!Array.isArray(rows) || rows.length > 10000) throw failed;
  const slack = filter.service === 'slack';
  const channel = row.args.channel_id ?? row.args.channel;
  if (slack && (typeof channel !== 'string' || channel.replace(/^#/,'') !== filter.channel))
    throw new HubError('Use the channel ID or name saved with this Slack connection.');
  return rows.map(value => {
    if (!object(value)) throw failed;
    const id = slack ? value.ts : value.id ?? value.message_id ?? value.messageId;
    const date = slack ? value.ts : value.email_ts ?? value.internal_date ?? value.internalDate ?? value.date ?? value.received_at;
    if (typeof id !== 'string' || !id || (typeof date !== 'string' && typeof date !== 'number')) throw failed;
    const n = Number(date);
    const at = Number.isFinite(n) ? (n < 1e11 ? n * 1000 : n) : Date.parse(String(date));
    if (!Number.isFinite(at) || at <= 0) throw failed;
    const from = address(slack ? value.user_name ?? value.user : value.from_ ?? value.from);
    const to = address(value.to);
    const subject = typeof value.subject === 'string' ? value.subject : undefined;
    if ((filter.from && !from) || (filter.to && !to) || (filter.subject && subject === undefined))
      throw new HubError('This read omits a field needed for the filters. Check the source in Connected tools.');
    return {id, at, from, to, subject};
  });
}
