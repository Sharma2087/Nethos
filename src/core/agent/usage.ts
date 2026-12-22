// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../settings';
import type { AgentProvider, ModelReport } from './types';

const purposes = [
  'Daily summary', 'Thread summary', 'Home Ask', 'Project Ask', 'Thread Ask', 'Project notes',
  'Loop review', 'Conflict review', 'Reply draft', 'Thread continuation', 'Widget', 'Guide',
  'Inbox', 'Tool check', 'Loop continuation', 'Provider check', 'Branch comparison', 'Loop goal', 'Other',
] as const;
export type UsagePurpose = typeof purposes[number];
export interface ModelUsageRow {
  provider: string;
  model: string;
  purpose: UsagePurpose;
  calls: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  tokenReports: number;
  costUsd: number;
  costReports: number;
}
export interface ModelUsageView { month: string; months: string[]; rows: ModelUsageRow[] }
interface Attempt {
  provider: string;
  model?: string;
  purpose: UsagePurpose;
  failed: boolean;
  usage?: ModelReport;
}

const providers = ['claude-cli', 'codex-cli', 'anthropic-api', 'cursor-cli', 'other'];
const validModel = /^[\w.:[\]-]{1,80}$/;
const maxRows = 256;
function monthKey(month: string) {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw Error('Choose a month in YYYY-MM format.');
  return month;
}
function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function cost(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
function validRow(row: ModelUsageRow) {
  return row && providers.includes(row.provider) && purposes.includes(row.purpose) &&
    typeof row.model === 'string' && validModel.test(row.model) &&
    [row.calls,row.failed,row.inputTokens,row.outputTokens,row.tokenReports,row.costReports].every(count) &&
    cost(row.costUsd) && Math.max(row.failed,row.tokenReports,row.costReports) <= row.calls &&
    Object.keys(row).length === 10;
}

/** Single app process. Each completed request updates one local-month total, never a log of prompts or events. */
export class ModelUsageLedger {
  constructor(private dir: string, private now = Date.now) {}

  private current() {
    const date = new Date(this.now());
    return String(date.getFullYear()) + '-' + String(date.getMonth()+1).padStart(2,'0');
  }
  private file(month: string) { return path.join(this.dir, monthKey(month)+'.json'); }
  private rows(month: string): ModelUsageRow[] {
    const file = this.file(month);
    if (!existsSync(file)) return [];
    const rows = JSON.parse(readFileSync(file,'utf8'));
    if (!Array.isArray(rows) || rows.length > maxRows || !rows.every(validRow)) throw Error('Could not read model usage for this month.');
    return rows;
  }
  read(month = this.current()): ModelUsageView {
    const rows = this.rows(month);
    const months = existsSync(this.dir) ? readdirSync(this.dir).filter(x => /^\d{4}-(0[1-9]|1[0-2])\.json$/.test(x)).map(x => x.slice(0,7)) : [];
    return {month,months:[...new Set([this.current(),...months])].sort().reverse(),rows};
  }
  clear(month: string): ModelUsageView {
    const file = this.file(month);
    rmSync(file+'.tmp',{force:true});
    rmSync(file,{force:true});
    return this.read();
  }
  record({provider, model, purpose, failed, usage}: Attempt) {
    // Accounting must never prevent a reply, or turn a successful request into a retry.
    try {
      const month = this.current();
      const rows = this.rows(month);
      if (!providers.includes(provider)) provider = 'other';
      if (!purposes.includes(purpose)) purpose = 'Other';
      if (typeof model !== 'string' || !validModel.test(model)) model = 'Default';
      let row = rows.find(x => x.provider === provider && x.model === model && x.purpose === purpose);
      if (!row) {
        if (rows.length >= maxRows - 1) {
          provider = 'other'; model = 'Other'; purpose = 'Other';
          row = rows.find(x => x.provider === provider && x.model === model && x.purpose === purpose);
        }
        if (!row) {
          row = {provider,model,purpose,calls:0,failed:0,inputTokens:0,outputTokens:0,tokenReports:0,costUsd:0,costReports:0};
          rows.push(row);
        }
      }
      row.calls++;
      if (failed) row.failed++;
      if (usage && count(usage.inputTokens) && count(usage.outputTokens)) {
        row.tokenReports++;
        row.inputTokens += usage.inputTokens;
        row.outputTokens += usage.outputTokens;
      }
      if (usage && cost(usage.costUsd)) {
        row.costReports++;
        row.costUsd += usage.costUsd;
      }
      if (!validRow(row)) return;
      mkdirSync(this.dir,{recursive:true,mode:0o700});
      const file = this.file(month);
      writeFileSync(file+'.tmp',JSON.stringify(rows),{mode:0o600});
      renameSync(file+'.tmp',file);
    } catch { /* Keep the last intact month if storage fails. */ }
  }
}

export const modelUsage = new ModelUsageLedger(path.join(DATA_DIR,'model-usage'));
export const readModelUsage = (month?: string) => modelUsage.read(month);
export const clearModelUsage = (month: string) => modelUsage.clear(month);

/** A provider request may have several tool turns, followed by an error even after a usage report. */
export function meterProvider(provider: AgentProvider, ledger = modelUsage): AgentProvider {
  return {...provider, async ask(input, emit, signal, tools) {
    if (signal.aborted) return;
    let done = false, failed = false;
    let usage: ModelReport | undefined;
    let model: string | undefined;
    try {
      await provider.ask({...input, reportUsage: (id, totals) => {
        if (id) model = model && model !== id ? 'Mixed' : id;
        if (totals) usage = totals;
      }}, event => {
        if (event.type === 'done') { done = true; usage = event.usage ?? usage; }
        if (event.type === 'error') failed = true;
        emit(event);
      }, signal, tools);
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      ledger.record({provider:provider.id,model:model ?? input.model,purpose:input.purpose ?? 'Other',
        failed:failed || !done || signal.aborted,usage});
    }
  }};
}

export function claudeReport(result: Record<string,unknown>): ModelReport {
  const u = result.usage as Record<string,unknown> | undefined;
  const input = u?.input_tokens;
  const read = u?.cache_read_input_tokens ?? 0;
  const write = u?.cache_creation_input_tokens ?? 0;
  return {
    inputTokens:count(input) && count(read) && count(write) ? input + read + write : undefined,
    outputTokens:count(u?.output_tokens) ? u.output_tokens : undefined,
    costUsd:cost(result.total_cost_usd) ? result.total_cost_usd : undefined,
  };
}

export function claudeReceiptModel(result: Record<string,unknown>) {
  const models = result.modelUsage;
  if (!models || typeof models !== 'object' || Array.isArray(models)) return undefined;
  const ids = Object.keys(models);
  return ids.length > 1 ? 'Mixed' : ids[0];
}

/** Some connectors invoke the CLI directly. Only the final CLI receipt carries totals. */
export function recordClaudeRun(stdout: string, purpose: 'Tool check'|'Inbox', model: string | undefined, failed: boolean) {
  let usage: ModelReport | undefined;
  try {
    const text = stdout.trimEnd();
    const result = JSON.parse(text.slice(text.lastIndexOf('\n')+1));
    if (result?.type === 'result') {
      usage = claudeReport(result);
      model = claudeReceiptModel(result) ?? model;
    }
  } catch { /* An interrupted or outdated CLI may have no receipt. */ }
  modelUsage.record({provider:'claude-cli',purpose,model,failed,usage});
}
