// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { healthRoutes } from '../../health/routes';
import { productEnv } from '../../product-env';
import { estimateCoverage } from '../estimate-coverage';
import { populationOf, reconcileSources, type WorkPopulation } from '../population';
import { createHash } from 'node:crypto';
import { readSecret, saveSecret } from '../../keychain';
import { docsTracker } from './docs';
import { jiraTracker, readJiraDetail } from './jira';
import { ISSUE_KEY } from './jira-evidence';
import { tasksTracker } from './tasks';
import { githubSource, githubTracker, githubTrackerAccess, suggestedGitHubApi } from './github';
import { gitlabTracker, gitlabSource } from './gitlab';
import { linearTracker } from './linear';
import type { Tracker, TrackerConfig, TrackerContext, TrackerFeature, TrackerStatus } from './types';
import { cleanTicketCreateInput, TrackerCreateNotSentError, TrackerCreateUnconfirmedError, type TrackerCreateOptions, type TrackerCreateSelection, type ScopeCheck, type TrackerScopePreview, type TrackerSetupOptions, type TrackerTicketCreateInput, type TrackerTicketReceipt, type TrackerTicketTransport } from './action-types';
import { readTrackerAccessWithStore, saveTrackerAccessWithStore, trackerAccessKeys, trackerCredentialIdentity, type TrackerAccess } from './access';
export { trackerCredentialIdentity } from './access';
export type { TrackerAccess } from './access';
export { TrackerCreateNotSentError, TrackerCreateUnconfirmedError } from './action-types';
export type { TrackerCreateOptions, TrackerCreateSelection, TrackerDiagnostic, TrackerScopePreview, TrackerSetupOptions, TrackerTicketCreateInput, TrackerTicketReceipt, TrackerTicketTransport } from './action-types';

export type { Tracker, TrackerConfig, TrackerFeature, TrackerStatus, TrackerTicket } from './types';

/** True refreshes every source. A tracker ID bypasses only that source's cache. */
export type TrackerRefresh = boolean | string;

/** Where features come from. Add a tracker (Azure Boards, Shortcut, …) here. */
export const TRACKERS: Tracker[] = [docsTracker, tasksTracker, githubTracker, gitlabTracker, linearTracker, jiraTracker];

export const trackerById = (id: string) => TRACKERS.find((t) => t.id === id);

/** A tracker's settings for a project: what you saved, over its defaults. */
export function trackerConfig(t: Tracker, saved?: Record<string, TrackerConfig>): TrackerConfig {
  return { enabled: t.defaultEnabled, ...(saved?.[t.id] ?? {}) };
}

type BaseContext = Omit<TrackerContext, 'config' | 'secret'>;

async function contextFor(t: Tracker, base: BaseContext, config: TrackerConfig): Promise<{ ctx: TrackerContext; secret?: TrackerStatus['secret'] }> {
  if (t.id === 'jira' && config.jiraSource === 'codex') return { ctx: { ...base, config }, secret: { label: 'API token', help: 'Read access is enough for Plan.', saved: false } };
  if (t.id === 'gitlab') return { ctx: { ...base, config, gitlab: gitlabSource(base.project, config) } };
  if (!t.secret) return { ctx: { ...base, config } };
  if (t.id === 'github') {
    const github = githubSource(base.project, config);
    const access = config.enabled ? await githubTrackerAccess(github, () => readTrackerAccess(t.id, base.project.id, config)) : undefined;
    github.shared = access?.shared;
    return {
      ctx: { ...base, config, github, secret:access?.value },
      secret: {label:t.secret.label,help:t.secret.help,saved:!!access?.value,from:access?.source},
    };
  }
  if (!config.enabled) return { ctx: { ...base, config }, secret: { label: t.secret.label, help: t.secret.help, saved: false } };
  const s = await readTrackerAccess(t.id, base.project.id, config);
  return { ctx: { ...base, config, secret: s.value }, secret: { label: t.secret.label, help: t.secret.help, saved: !!s.value, from: s.source } };
}

// Remote trackers are slow and rate-limited, so their results are kept for ttlMs,
// and the last good result stays on screen when a sync fails.
interface Cached {
  key: string;
  at: number;
  attemptedAt?: number;
  features: TrackerFeature[];
  error?: string;
  readAt?: number;
  lastCompleteAt?: number;
  warnings?: string[];
  complete: boolean;
}
const cache = new Map<string, Cached>();
const inflight = new Map<string, { key: string; promise: Promise<Cached> }>();

const slotFor = (projectId: string, trackerId: string) => JSON.stringify([projectId, trackerId]);

/** A failed or partial read has its own retry time, separate from the last good data. */
export function trackerCacheExpiry(projectId: string, trackerId: string): number {
  const entry = cache.get(slotFor(projectId, trackerId));
  const tracker = trackerById(trackerId);
  return entry && tracker ? entry.at + tracker.ttlMs : Infinity;
}

export function forgetTrackers(projectId: string, trackerId?: string): void {
  for (const id of trackerId ? [trackerId] : TRACKERS.map((tracker) => tracker.id)) {
    const slot = slotFor(projectId, id);
    const entry = cache.get(slot);
    if (entry) cache.set(slot, { ...entry, at: 0 });
    inflight.delete(slot);
  }
}

const fingerprint = (trackerId: string, ctx: TrackerContext) =>
  createHash('sha256')
    .update(JSON.stringify([
      ctx.config, ctx.secret,
      // GitHub can resolve its repository from the project's remotes, without a settings change.
      trackerId === 'github' ? [ctx.project.remotes, ctx.github] : undefined,
      trackerId === 'gitlab' ? ctx.gitlab : undefined,
      trackerId === 'linear' ? productEnv('LINEAR_URL') : undefined,
    ]))
    .digest('hex')
    .slice(0, 16);

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const safeMessage = (error: unknown, secret?: string) => secret ? message(error).split(secret).join('[redacted]') : message(error);

async function collectNow(t: Tracker, ctx: TrackerContext, key: string, attemptedAt: number): Promise<Cached> {
  const warnings = new Set<string>();
  let complete = true;
  const recordWarning = (text: string) => {
    const safe = safeMessage(text, ctx.secret);
    warnings.add(safe);
    return safe;
  };
  const found = await t.collect({ ...ctx, warn: (text) => {
    const safe = recordWarning(text);
    ctx.warn?.(safe);
  }, scopeIncomplete: (text) => {
    complete = false;
    const safe = recordWarning(text);
    ctx.scopeIncomplete?.(safe);
  } });
  const features = found.map((feature) => feature.warnings ? { ...feature, warnings: feature.warnings.map(recordWarning) } : feature);
  const at = Date.now();
  const scopeComplete = complete && !features.some((f) => f.scopeComplete === false);
  return { key, at, attemptedAt, readAt: at, features, warnings: [...warnings], complete: scopeComplete, lastCompleteAt: scopeComplete ? at : undefined };
}

async function attempt(t: Tracker, ctx: TrackerContext, key: string, previous?: Cached): Promise<Cached> {
  const attemptedAt = Date.now();
  try {
    const result = await collectNow(t, ctx, key, attemptedAt);
    if (result.complete) return result;
    if (previous?.lastCompleteAt !== undefined && previous.readAt === previous.lastCompleteAt) {
      // Partial snapshots can omit members of a known epic. Keep one coherent population and mark it stale.
      return { ...result, features: previous.features, readAt: previous.readAt, lastCompleteAt: previous.lastCompleteAt };
    }
    return { ...result, lastCompleteAt: previous?.lastCompleteAt };
  } catch (error) {
    return {
      key, at: Date.now(), attemptedAt, readAt: previous?.readAt, lastCompleteAt: previous?.lastCompleteAt,
      features: previous?.features ?? [], warnings: previous?.warnings ?? [], complete: false,
      error: safeMessage(error, ctx.secret),
    };
  }
}

async function fetchCached(t: Tracker, ctx: TrackerContext, force: boolean): Promise<Cached> {
  const slot = slotFor(ctx.project.id, t.id);
  const key = fingerprint(t.id, ctx);
  const cached = cache.get(slot);
  const previous = cached?.key === key ? cached : undefined;
  const running = inflight.get(slot);
  if (running?.key === key) return running.promise;
  const manual = ctx.gitlab?.via === 'claude' ? 'GitLab through Claude' :
    ctx.github?.via === 'claude' ? 'GitHub through Claude' : ctx.github?.via === 'codex' ? 'GitHub through Codex' : undefined;
  if (!ctx.explicit && manual) {
    if (!previous) return {key, at:Date.now(), features:[], complete:false,
      error:'Choose Read again in Trackers to read ' + manual + '.'};
    if (Date.now() - previous.at < t.ttlMs) return previous;
    return {...previous, complete:false, error:'Choose Read again in Trackers to update ' + manual + '.'};
  }
  if (!force && previous && Date.now() - previous.at < t.ttlMs) return previous;
  const promise = attempt(t, ctx, key, previous).then((result) => {
    // A settings change can start another collection. Never publish the old scope over the new one.
    if (inflight.get(slot)?.promise === promise) { cache.set(slot, result); inflight.delete(slot); }
    return result;
  });
  inflight.set(slot, { key, promise });
  return promise;
}

/** Only expand an issue from the project's verified Jira population. The
 * caller's URL binds the row to its site and is never used for a request. */
export async function trackedJiraDetail(base: BaseContext, saved: Record<string, TrackerConfig> | undefined, key: string, url: string) {
  const config = trackerConfig(jiraTracker, saved);
  const refresh = new Error('Refresh Jira to verify that this issue is in the current scope.');
  if (!config.enabled || typeof key !== 'string' || key.length > 64 || !ISSUE_KEY.test(key) ||
      url !== config.site + '/browse/' + key) throw refresh;
  const slot = slotFor(base.project.id, 'jira');
  const selectedTicket = (entry?: Cached) => entry?.complete && entry.at > 0 && entry.features.flatMap(f => f.tickets).find(t =>
    !t.container && t.id === key && t.url === url && t.canonicalId === 'jira:' + config.site + ':' + key);
  const entry = cache.get(slot);
  const ticket = selectedTicket(entry);
  if (!entry || !ticket) throw refresh;
  const { ctx } = await contextFor(jiraTracker, base, config);
  if (fingerprint('jira', ctx) !== entry.key || cache.get(slot) !== entry) throw refresh;
  // Reuse the normal Jira cache. At expiry or during a refresh, check
  // membership again before asking for text. No other source is refreshed.
  const current = await fetchCached(jiraTracker, ctx, false);
  const verified = selectedTicket(current);
  if (!verified || verified.updatedAt !== ticket.updatedAt || cache.get(slot) !== current) throw refresh;
  const result = await readJiraDetail(ctx, verified);
  if (cache.get(slot) !== current) throw refresh;
  return result;
}

// Unlike the read-only detail drawer, writes cannot fall back to the last good
// population. Recollect only Jira, and require one stable, counted issue.
export async function jiraUpdateTarget(base: BaseContext, config: TrackerConfig, key: string) {
  if (!config.enabled || config.ticketAccess !== 'manage' || config.jiraSource === 'codex' ||
      !ISSUE_KEY.test(key)) throw new Error('Enable Jira updates for this project first.');
  const {ctx} = await contextFor(jiraTracker, base, config);
  const current = await fetchCached(jiraTracker, ctx, true);
  if (!current.complete || current.error || current !== cache.get(slotFor(base.project.id, 'jira')))
    throw new Error('Jira could not confirm the full scope. Refresh the tracker and try again.');
  const tickets = current.features.flatMap(f => f.tickets).filter(t => t.id === key);
  const ticket = tickets[0];
  if (!ticket?.jiraIssueId || tickets.some(t => t.container || t.jiraIssueId !== ticket.jiraIssueId ||
      t.canonicalId !== 'jira:' + config.site + ':' + key || t.url !== config.site + '/browse/' + key))
    throw new Error('Choose one issue in this project’s current Jira scope.');
  return {ctx, ticket};
}

/** A widget requests exactly one configured tracker. Do not wake up the other trackers on its page. */
export async function widgetIssueCount(id:'linear'|'jira', base:BaseContext, config:TrackerConfig, pin?:string) {
  if (!config?.enabled) throw Error('Enable this project tracker in Plan.');
  const tracker=trackerById(id)!;
  const {ctx}=await contextFor(tracker,base,config);
  const identity=createHash('sha256').update(JSON.stringify([id,base.project.id,config,fingerprint(id,ctx)])).digest('hex');
  if (pin && pin!==identity) throw Error('The tracker changed. Review the project source again.');
  const result=await fetchCached(tracker,ctx,true);
  if (result.error || !result.complete) throw Error('Couldn’t verify the complete issue count. Check the tracker in Plan.');
  const ids=new Set(result.features.flatMap(f=>f.tickets.filter(t=>!t.container).map(t=>t.canonicalId ?? t.id)));
  return {total:ids.size,complete:true,pin:identity};
}

/** Features from every enabled tracker, plus what each tracker reports about itself. */
export async function collectTrackers(base: BaseContext, saved?: Record<string, TrackerConfig>, force: TrackerRefresh = false): Promise<{ features: (TrackerFeature & { tracker: string })[]; status: TrackerStatus[] }> {
  const results = await Promise.all(
    TRACKERS.map(async (t) => {
      const config = trackerConfig(t, saved);
      if (t.id === 'github' && !saved?.github) {
        const api = suggestedGitHubApi(base.project);
        if (api) config.api = api;
      }
      const { ctx, secret } = await contextFor(t, base, config);
      const status: TrackerStatus = { id: t.id, label: t.label, description: t.description, enabled: !!config.enabled, config, fields: t.fields, secret, features: 0, tickets: 0 };
      status.connectionVersion = (ctx.gitlab ?? ctx.github)?.version;
      if (ctx.gitlab) {
        const {repo,via,implicit,choices} = ctx.gitlab;
        status.gitlab = {repo,via,implicit,choices};
        ctx.explicit = force === 'gitlab';
      }
      if (ctx.github) {
        const {repo,via,choices,shared} = ctx.github;
        status.github = {repo,via,choices,shared};
        ctx.explicit = force === 'github';
      }
      if (!config.enabled) return { status, features: [] };
      const got = t.ttlMs > 0 ? await fetchCached(t, ctx, force === true || force === t.id) : await attempt(t, ctx, '');
      status.features = got.features.length;
      status.tickets = new Set(got.features.flatMap((f) => f.tickets.filter((t) => !t.container).map((t) => t.canonicalId ?? t.id))).size;
      status.fetchedAt = got.readAt;
      status.attemptedAt = got.attemptedAt;
      status.lastCompleteAt = got.lastCompleteAt;
      status.complete = got.complete;
      status.warnings = got.warnings;
      status.error = got.error;
      const caution = got.error
        ? 'The latest source read failed. Saved work remains visible and forecast dates are withheld.'
        : got.lastCompleteAt !== undefined && got.readAt === got.lastCompleteAt
        ? 'The latest source read was incomplete. The last complete scope is shown and forecast dates are withheld.'
        : 'The latest source read was incomplete. Forecast dates are withheld.';
      // Copies: work views annotate features and tickets. Partial data cannot supply an otherwise clean feature forecast.
      return { status, features: got.features.map((f) => ({
        ...f,
        ...(!got.complete ? { scopeComplete: false, historyComplete: false, warnings: [...(f.warnings ?? []), caution] } : {}),
        tracker: t.id, tickets: f.tickets.map((x) => ({ ...x })),
      })) };
    }),
  );
  const features = reconcileSources(results.flatMap((r) => r.features), { mirror: saved?.docs?.mirror });
  const status = results.map((r) => r.status);
  for (const source of status) {
    const owned = features.filter((f) => f.tracker === source.id);
    source.warnings = [...new Set([...(source.warnings ?? []), ...owned.flatMap((f) => f.warnings ?? [])])];
    if (owned.some((f) => f.scopeComplete === false)) source.complete = false;
  }
  return { features, status: status.filter(t => t.id !== 'gitlab' || t.enabled || !!t.gitlab?.choices.length) };
}

/** Checks and merges new settings for one tracker; throws a message for the user. */
export function updateTrackerConfig(id: string, saved: Record<string, TrackerConfig> | undefined, patch: Partial<TrackerConfig>): TrackerConfig {
  const t = trackerById(id);
  if (!t) throw new Error(`Unknown tracker ${id}`);
  const keys = new Set(['enabled', ...t.fields.map((f) => f.key)]);
  if (id === 'jira') for (const key of ['jiraSource', 'jiraProjectId', 'jiraConnector']) keys.add(key);
  const clean = Object.fromEntries(Object.entries(patch).filter(([k, v]) => keys.has(k) && (typeof v === 'string' || typeof v === 'boolean')));
  const next = { ...trackerConfig(t, saved), ...clean } as TrackerConfig;
  if ((id === 'jira' || id === 'linear') && next.ticketAccess === undefined) {
    // Preserve pre-existing enabled trackers when changing scope or turning them off.
    next.ticketAccess = saved?.[id]?.enabled ? 'create' : 'read';
  }
  return t.validate ? t.validate(next) : next;
}

/** Saves (or with '' removes) a tracker's token, bound to the address in its settings. */
export async function readTrackerAccess(id: string, projectId: string, config: TrackerConfig): Promise<TrackerAccess> {
  if (id === 'jira' && config.jiraSource === 'codex') return {};
  const t = trackerById(id);
  if (!t?.secret) return {};
  const keys = trackerAccessKeys(id, projectId, config, t.secret.account(config), t.secret.env, productEnv('LINEAR_URL') || 'https://api.linear.app/graphql');
  return readTrackerAccessWithStore(keys, { read: readSecret, save: saveSecret });
}
export async function saveTrackerSecret(id: string, saved: Record<string, TrackerConfig> | undefined, token: string, projectId?: string): Promise<boolean> {
  const t = trackerById(id);
  if (!t?.secret) throw new Error('This tracker takes no token.');
  const config = trackerConfig(t, saved);
  if (id === 'jira' && config.jiraSource === 'codex') throw new Error('Codex manages this Jira connection.');
  const account = t.secret.account(config);
  if (!account) throw new Error('Save the address first; the token is only ever sent there.');
  const keys = trackerAccessKeys(id, projectId, config, account, t.secret.env, productEnv('LINEAR_URL') || 'https://api.linear.app/graphql');
  return saveTrackerAccessWithStore(keys, token, { read: readSecret, save: saveSecret });
}

export async function testTracker(id: string, base: BaseContext, saved?: Record<string, TrackerConfig>): Promise<string> {
  const t = trackerById(id);
  if (!t) throw new Error(`Unknown tracker ${id}`);
  const { ctx } = await contextFor(t, base, trackerConfig(t, saved));
  try {
    if (id === 'gitlab' || id === 'github') ctx.explicit = true;
    if (t.test) return await t.test(ctx);
    const features = await t.collect(ctx);
    return `Found ${features.length} features with ${features.reduce((n, f) => n + f.tickets.length, 0)} tickets.`;
  } catch (error) { throw new Error(safeMessage(error, ctx.secret)); }
}

/** This value travels with the open form, never with saved tracker settings. */
export function checkIssueSource(project: TrackerContext['project'], id: string, version?: unknown) {
  if ((id === 'github' || id === 'gitlab') && version !== undefined &&
      String(healthRoutes.version(project)) !== version)
    throw new Error('The repository connection changed. Reopen Trackers and check the source.');
}

async function actionContext(id: string, base: BaseContext, saved?: Record<string, TrackerConfig>, patch?: Partial<TrackerConfig>, token?: string, allowDocs = false, keylessSetup = false): Promise<{ tracker: Tracker; ctx: TrackerContext }> {
  const tracker = trackerById(id);
  if (!tracker || !['jira', 'linear', ...(allowDocs ? ['docs','tasks','github','gitlab'] : [])].includes(id)) throw new Error('Choose a supported source for this operation.');
  checkIssueSource(base.project, id, patch?.connectionVersion);
  if (id === 'gitlab' && token !== undefined) throw new Error('Manage GitLab access in Connected tools.');
  if ((id === 'docs' || id === 'tasks') && token !== undefined) throw new Error('Repository documents do not use a token.');
  const merged = { ...trackerConfig(tracker, saved), ...patch } as TrackerConfig;
  if (id === 'jira' && merged.jiraSource === 'codex') {
    if (token !== undefined) throw new Error('Codex manages this Jira connection.');
    const config = tracker.validate!({ ...merged, enabled: keylessSetup ? false : merged.enabled });
    // Selecting Jira is distinct from explicitly requesting a different account.
    // This hint belongs to setup and is stripped from the validated config.
    return { tracker, ctx: { ...base, config, explicit: patch?.autoJira !== true } };
  }
  const normalized = tracker.validate ? tracker.validate(keylessSetup && id === 'jira' ? { enabled: false, site: merged.site ?? '', email: merged.email ?? '', scopedToken: merged.scopedToken ?? false, projects: merged.projects ?? '', periods: merged.periods ?? '' } : merged) : merged;
  const config = keylessSetup ? { ...normalized, enabled: true } : normalized;
  let ctx: TrackerContext;
  if (token !== undefined) {
    if (typeof token !== 'string' || !token.trim() || token.length > 20_000 || /[\r\n]/.test(token)) throw new Error('Provide a valid draft token.');
    if (productEnv('NO_SECRETS') === '1') {
      const endpoint = id === 'github' ? String(config.api ?? '') : id === 'jira' ? String(config.site ?? '') : productEnv('LINEAR_URL');
      let local = false;
      try { const url = new URL(endpoint ?? ''); local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && ['http:', 'https:'].includes(url.protocol); } catch { /* No fixture endpoint. */ }
      if (!local) throw new Error('Scratch mode cannot send a draft token to a live tracker. Use a loopback mock for this check.');
    }
    ctx = { ...base, config, secret: token.trim(), ...(id === 'github' && {github:githubSource(base.project, config)}) };
  } else if (patch && ['jira', 'linear'].includes(id) && (
    id === 'jira' && saved?.jira?.jiraSource === 'codex' ||
    trackerCredentialIdentity(id, config, productEnv('LINEAR_URL') || 'https://api.linear.app/graphql') !==
      trackerCredentialIdentity(id, trackerConfig(tracker, saved), productEnv('LINEAR_URL') || 'https://api.linear.app/graphql')
  )) ctx = { ...base, config };
  else ctx = (await contextFor(tracker, base, config)).ctx;
  if (id === 'github' && token !== undefined && ctx.github?.via && ctx.github.via !== 'direct')
    throw new Error('Manage the selected GitHub connection in Connected tools.');
  checkIssueSource(base.project, id, patch?.connectionVersion);
  return { tracker, ctx };
}

/** Discover labels/IDs with read-only calls before the user knows project keys. */
export async function trackerSetupOptions(id: string, base: BaseContext, saved?: Record<string, TrackerConfig>, partialDraft?: Partial<TrackerConfig>, draftToken?: string, browse = false): Promise<TrackerSetupOptions> {
  const { tracker, ctx } = await actionContext(id, base, saved, { ...partialDraft, enabled: true }, draftToken, true, !browse);
  if (!tracker.setupOptions) throw new Error('Setup discovery is not available for this source.');
  try {
    if (tracker.secret && !ctx.secret && id !== 'github' && !(id === 'jira' && ctx.config.jiraSource === 'codex'))
      throw new Error(id === 'linear' ? 'Add a Linear API key to read cycles and estimates.' : 'Enter a token for this Jira site and account.');
    const result = await tracker.setupOptions(ctx, browse);
    return { ...result, diagnostics: result.diagnostics.map((diagnostic) => ({ ...diagnostic, message: safeMessage(diagnostic.message, ctx.secret) })) };
  } catch (error) { return { projects: [], teams: [], versionsByProject: {}, complete: false, diagnostics: [{ code: 'SETUP_READ_FAILED', message: safeMessage(error, ctx.secret) }] }; }
}

function scopeCheck(population: WorkPopulation): ScopeCheck {
  const {estimated, estimateTotal, scales} = estimateCoverage(population.items);
  const known = !population.conflicts && population.items.every(item => item.statusKnown);
  return { done: known ? population.counts.done : undefined, remaining: known ? population.counts.remaining : undefined,
    dropped: population.counts.dropped, estimated, estimable: estimateTotal, scales };
}

/** No cache, settings writes or credential writes. A draft token lives only in this call. */
export async function previewTracker(id: string, base: BaseContext, saved?: Record<string, TrackerConfig>, patch?: Partial<TrackerConfig>, token?: string): Promise<TrackerScopePreview> {
  const { tracker, ctx } = await actionContext(id, base, saved, { ...patch, enabled: true }, token, true);
  const warnings = new Set<string>();
  let sourceComplete = true;
  try {
    let boards: TrackerSetupOptions['boards'];
    const features = await tracker.collect({ ...ctx, explicit: id === 'gitlab' || id === 'github', previewBoards: options => { boards = options; }, warn: (text) => warnings.add(safeMessage(text, ctx.secret)), scopeIncomplete: (text) => { sourceComplete = false; warnings.add(safeMessage(text, ctx.secret)); } });
    for (const feature of features) for (const warning of feature.warnings ?? []) warnings.add(safeMessage(warning, ctx.secret));
    const population = populationOf(features.map((feature) => ({ ...feature, tracker: id })));
    for (const warning of population.warnings) warnings.add(safeMessage(warning, ctx.secret));
    const complete = sourceComplete && !population.conflicts && !features.some((f) => f.scopeComplete === false);
    const historyComplete = complete && !features.some((f) => f.historyComplete === false) && population.items.every((item) => item.statusKnown && (item.ticket.status !== 'done' || (Number.isFinite(item.ticket.doneAt) && item.ticket.doneAt! <= Date.now())));
    const sample = features.slice(0, 12).map(feature => {
      const counted = populationOf([{ ...feature, tracker: id }]);
      const examples = counted.items.slice(0, 5).map(({ticket, statusKnown}) => ({
        key: ticket.id, title: ticket.title, state: statusKnown ? ticket.rawStatus || ticket.status
          : (id === 'jira' || id === 'linear') && ticket.rawStatus ? ticket.rawStatus : 'Unrecorded',
        estimate: typeof ticket.sp === 'number' && Number.isFinite(ticket.sp) && ticket.sp >= 0 ? ticket.sp : undefined,
      }));
      return { id:feature.id, key:feature.key, title:feature.title, area:feature.area, ...(feature.doc ? { doc: feature.doc, related: feature.related?.map(r => r.path).filter((path): path is string => !!path) } : {}), tickets:counted.counts.total, checked:scopeCheck(counted), examples };
    });
    const sprintNames = [...new Set(population.items.flatMap(({ticket}) => ticket.jiraSprints?.map(s => s.name) ?? []))];
    return { provider: id, ...(boards && { boards }), ...(sprintNames.length && { sprintNames }), complete, historyComplete, features: features.length, tickets: population.counts.total, checked:scopeCheck(population), sample, diagnostics: [...(!features.length ? [{ code: 'NO_MATCHES', message: 'No matching features were returned. This does not prove that inaccessible work does not exist.' }] : []), ...(!complete ? [{ code: 'SCOPE_INCOMPLETE', message: 'The selected scope could not be completely read; forecast dates must be withheld.' }] : []), ...(!historyComplete ? [{ code: 'HISTORY_INCOMPLETE', message: 'Completion history is incomplete; a reliable pace is not available.' }] : []), ...(population.estimates.mixed ? [{ code: 'MIXED_ESTIMATE_UNITS', message: 'Different estimate scales are kept separate.' }] : []), ...[...warnings].map((text) => ({ code: 'SOURCE_WARNING', message: text })), ...(features.length > 12 ? [{ code: 'SAMPLE_CAPPED', message: 'The preview shows the first 12 features; counts cover the bounded source read.' }] : [])] };
  } catch (error) {
    return { provider: id, complete: false, historyComplete: false, features: 0, tickets: 0, sample: [], diagnostics: [{ code: 'SOURCE_READ_FAILED', message: safeMessage(error, ctx.secret) }] };
  }
}

export async function trackerCreateOptions(id: string, base: BaseContext, saved?: Record<string, TrackerConfig>, selection: TrackerCreateSelection = {}): Promise<TrackerCreateOptions> {
  const { tracker, ctx } = await actionContext(id, base, saved);
  if (ctx.config.ticketAccess === 'read') throw new Error('Track only is enabled. Change Ticket actions in Plan → Trackers to create issues.');
  if (!ctx.config.enabled || !tracker.createOptions) throw new Error('Enable and configure this source before creating tickets.');
  try { return await tracker.createOptions(ctx, selection); } catch (error) { throw new Error(safeMessage(error, ctx.secret)); }
}
export async function createTrackerTicket(id: string, base: BaseContext, saved: Record<string, TrackerConfig> | undefined, input: TrackerTicketCreateInput, transport?: TrackerTicketTransport): Promise<TrackerTicketReceipt> {
  const { tracker, ctx } = await actionContext(id, base, saved);
  ctx.ticketTransport = transport;
  if (ctx.config.ticketAccess === 'read') throw new TrackerCreateNotSentError('Track only is enabled. Change Ticket actions in Plan → Trackers to create issues.');
  if (!ctx.config.enabled || !tracker.createTicket) throw new Error('Enable and configure this source before creating tickets.');
  try { const receipt = await tracker.createTicket(ctx, cleanTicketCreateInput(input)); forgetTrackers(base.project.id, id); return receipt; }
  catch (error) {
    const text = safeMessage(error, ctx.secret);
    if (error instanceof TrackerCreateUnconfirmedError) throw new TrackerCreateUnconfirmedError(text);
    if (error instanceof TrackerCreateNotSentError) throw new TrackerCreateNotSentError(text);
    throw new Error(text);
  }
}
export async function readTrackerTicket(id: string, base: BaseContext, saved: Record<string, TrackerConfig> | undefined, reference: string, transport?: TrackerTicketTransport): Promise<TrackerTicketReceipt> {
  const { tracker, ctx } = await actionContext(id, base, saved);
  ctx.ticketTransport = transport;
  if (!ctx.config.enabled || !tracker.readTicket) throw new Error('Enable and configure this source before reading a ticket.');
  if (typeof reference !== 'string' || !reference || reference.length > 200) throw new Error('Provide a ticket key or ID.');
  try { return await tracker.readTicket(ctx, reference); } catch (error) { throw new Error(safeMessage(error, ctx.secret)); }
}
