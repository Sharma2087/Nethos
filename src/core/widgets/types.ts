// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

/**
 * Widgets are sections on Home or a project's Overview that you ask for in plain words.
 *
 *   data   a number, chart or table from a fixed catalog of metrics that Nethos computes
 *          itself (metrics.ts). A model only helps pick which metric you meant; refreshing needs no
 *          model. Widget chat can include selected source rows in an explicit request.
 *   query  a custom combination of supported data, filters, grouping and aggregation.
 *   connector  a reviewed project task count from a host tool or a user-imported result.
 *   activity   an on-demand chart of daily messages from a reviewed project source.
 *   snapshot   a bounded CSV or JSON table imported explicitly. No connection or model.
 *   brief  a few lines written by the small model from the portfolio digest (a status for
 *          your manager, the top risks). Each refresh is one short model run.
 *
 * Activity charts store reviewed filters and daily counts. They never run on a schedule.
 */
import type { TaskBinding } from '../widget-sources/types';

export type MetricId =
  | 'project_status'
  | 'merged_per_day'
  | 'tickets_per_day'
  | 'threads_by_phase'
  | 'branches_by_state'
  | 'waiting_on_you'
  | 'messages_waiting'
  | 'ready_to_merge'
  | 'stalled_branches'
  | 'busiest_threads';

export type WidgetView = 'table' | 'bars' | 'line' | 'stat';
export type GroupBy = 'none' | 'project' | 'tool';

export type WidgetSource = 'branches' | 'threads' | 'tickets' | 'landings' | 'commits';
export type WidgetMeasure = 'count' | 'ahead' | 'behind' | 'dirty' | 'tokens' | 'turns' | 'points';

export interface WidgetQuery {
  source: WidgetSource;
  measure: WidgetMeasure;
  groupBy?: string;
  filters?: { field: string; op: 'eq' | 'neq' | 'gte' | 'lte'; value: string | number }[];
  /** Calendar months including the current month, for Git commit history. */
  months?: number;
  /** Calendar days including today, for dated sources. */
  days?: number;
}

export interface WidgetSpec {
  appearance?: import('./appearance').Appearance;
  previousAppearance?: import('./appearance').Appearance|null;
  id: string;
  kind: 'data' | 'query' | 'brief' | 'connector' | 'activity' | 'snapshot';
  title: string;
  /** What you asked for, in your words. */
  ask: string;
  /** Where it shows: absent or empty is Home; otherwise the project's Overview. */
  place?: string;
  /** Width in twelfths on a project Overview: 3, 4, 6, 8 or 12. Home owns its layout. */
  cols?: number;
  /** Project ids it covers; empty means every project. */
  projects: string[];
  /** Keep an explicit Home selection when it includes every project currently configured. */
  fixedProjects?: true;
  /** Minutes between refreshes on its own; 0 means only when you ask. */
  refreshMin: number;
  onChange?: true;
  createdAt: number;
  // data
  metric?: MetricId;
  view?: WidgetView;
  /** How many days back it looks, for the metrics that have a window. */
  days?: number;
  groupBy?: GroupBy;
  limit?: number;
  query?: WidgetQuery;
  /** Reviewed live HTML layout. Its data comes from the widget's ordinary source. */
  html?: string;
  designer?: import('./drafts').DesignerChoice;
  chart?: import('./chart-spec').ChartDefinition;
  connector?: TaskBinding;
  activity?: import('../widget-sources/activity').ActivityBinding;
  /** Disconnected CSV/JSON. No file handle, credentials or refresh worker. */
  localTable?: import('./local-table').LocalTable;
  importedAt?: number;
  // brief
  /** What to write, as an instruction to the model. */
  prompt?: string;
}

/** One line of a chart. `slot` picks its colour: a tool by name, a project by its fixed place in the palette, -1 for "Other". */
export interface Series {
  key: string;
  label: string;
  slot: number;
  tool?: string;
  values: number[];
}

export type WidgetData =
  | { kind: 'stat'; value: string; label: string; foot?: string; tone?: 'ok' | 'warn' | 'risk' }
  | { kind: 'series'; chart: 'bars' | 'line'; x: string[]; /** day: x holds dates (ms as text); else category names. */ axis: 'day' | 'category'; axisLabel?: string; categoryTones?: ('neutral' | 'blue' | 'green' | 'amber')[]; series: Series[]; unit: string; total: number }
  | { kind: 'table'; columns: { key: string; label: string; align?: 'r' }[]; rows: Record<string, string | number | undefined>[]; more?: number }
  | { kind: 'chart'; rows: Record<string, string | number>[]; columns: string[]; empty?: string; extent?: [number, number] }
  | { kind: 'brief'; text: string };

export interface WidgetResult {
  spec: WidgetSpec;
  data?: WidgetData;
  /** The saved layout cannot display this refresh. Show its verified data directly. */
  layoutUnavailable?: boolean;
  /** When the data was worked out (data) or written (brief). */
  at: number;
  /** One line on what exactly is counted, shown under the widget. */
  note?: string;
  error?: string;
  /** A brief is being written right now. */
  running?: boolean;
  /** A short-lived proof of a successful source preview. Only returned to the creating window. */
  receipt?: string;
  /** Last attempted source read, including failed refreshes. */
  attemptedAt?: number;
  observedAt?: number;
  expiresAt?: number;
}

export interface MetricInfo {
  id: MetricId;
  label: string;
  /** What it shows, for the gallery and for the model that picks one. */
  what: string;
  views: WidgetView[];
  groups: GroupBy[];
  /** Has a look-back window. */
  windowed: boolean;
  defaults: { view: WidgetView; days?: number; groupBy?: GroupBy; cols: number };
}

export class UnsupportedDesign extends Error {}
/** A designer may suggest a review form. Only the project can resolve the connection. */
export type SourceSuggestion = {service:'tasks'} | {service:'connected'} | {service:'tools'} |
  {service:'gmail'|'slack';days:number;compare:boolean} |
  {service:'gitlab';event:'created'|'merged';days:number;compare:boolean;mine:boolean};
export class DesignQuestion extends UnsupportedDesign {
  constructor(question:string,readonly choices:string[],readonly suggestion?:SourceSuggestion) {super(question);}
}
