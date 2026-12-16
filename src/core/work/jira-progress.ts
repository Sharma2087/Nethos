// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { randomUUID } from 'node:crypto';
import { branchByThread, localTargetHead } from '../commit-status';
import type { Engine } from '../engine';
import { commitId, localHeads } from '../landing/git';
import { isOpen } from '../lifecycle';
import { threadReferenceIdentity } from '../project-links';
import type { Branch, Project, Session } from '../types';
import { git } from '../util';
import { readPlan } from './index';
import { jiraComment, jiraFacts, type JiraFact } from './jira-facts';
import { JiraProgressStore, digest, type JiraWatch, type JiraHistory } from './jira-progress-store';
import type { JiraProgressRequest, JiraProgressView } from './jira-progress-types';
import { jiraUpdateTarget, TrackerCreateNotSentError, type TrackerConfig } from './trackers';
import { ISSUE_KEY } from './trackers/jira-evidence';
import { readUpdateIssue, finishUpdateIssue, postUpdateComment } from './trackers/jira-update';

type Evidence = NonNullable<Parameters<typeof jiraFacts>[3]>;
type Preview = { project: string; thread: string; key: string; stamp: string; expires: number };
const changed = () => Error('The branch, thread or Jira issue changed. Check again before updating.');
const stages = (project: Project, branch: Branch, fact: JiraFact) =>
  digest(project.id, project.baseBranch, branch.name, fact.kind);
function automatic(facts: JiraFact[], stage: (fact:JiraFact)=>string, watch: JiraWatch, history: JiraHistory) {
  // A stream of commits or pipeline reruns must not become a stream of comments.
  return facts.filter(f => !watch.baseline.includes(stage(f)) && !history.stages.includes(stage(f)));
}

async function verifyRefs(project: Project, session: Session, branch: Branch, pinned?: string, finishing = false) {
  const head = branch.head;
  const base = localTargetHead(project);
  if (!head || !base || !commitId.test(head) || !commitId.test(base)) throw changed();
  const refs = await localHeads(project);
  if (refs.get(branch.name) !== head || refs.get(project.baseBranch) !== base) throw changed();
  if (session.worktreePath) {
    const ref = await git(session.worktreePath, ['symbolic-ref','--quiet','HEAD']);
    if (ref.code !== 0 || ref.stdout.trimEnd() !== 'refs/heads/' + branch.name) throw changed();
  }
  if (finishing) {
    for (const worktree of project.worktrees.filter(w => w.exists && w.branch === branch.name)) {
      const result = await git(worktree.path,['status','--porcelain=v1','--untracked-files=normal']);
      if (result.code !== 0 || result.stdout) throw changed();
    }
  }
  if (pinned !== undefined && pinned !== head &&
      (!commitId.test(pinned) || (await git(project.root,['merge-base','--is-ancestor',pinned,head])).code !== 0))
    throw Error('Branch history changed. Turn off automatic comments and review the new branch tip.');
}

const defaults = {
  config: (project: Project): TrackerConfig | undefined => readPlan(project).trackers?.jira,
  target: jiraUpdateTarget, read: readUpdateIssue, post: postUpdateComment, finish: finishUpdateIssue,
  verifyRefs, now: Date.now,
  evidence: async (_project: Project): Promise<Evidence> => ({now: Date.now()}),
};

/** Only desktop actions can authorize a transition or enable a watch. No
 * browser-supplied text, transition IDs or agent responses go to Jira. */
export class JiraProgress {
  private readonly store: JiraProgressStore;
  private readonly deps: typeof defaults;
  private readonly previews = new Map<string, Preview>();
  private readonly failures = new Map<string, string>();
  private next = 0;
  private running = false;
  private stopped = false;

  constructor(private readonly engine: Pick<Engine,'current'|'settings'|'jiraChanged'>, dir: string,
              dependencies: Partial<typeof defaults> = {}) {
    this.store = new JiraProgressStore(dir);
    this.deps = {...defaults,...dependencies};
  }

  private async local(projectId: string, thread: string, choice?: string) {
    const snap = await this.engine.current();
    const project = snap.projects.find(p => p.id === projectId);
    if (!project) throw Error('Select a current project.');
    const watch = this.store.watch(projectId,thread);
    const config = this.deps.config(project);
    const allowed = !!(config?.enabled && config.ticketAccess === 'manage' && config.jiraSource !== 'codex');
    const matches = snap.sessions.filter(s => s.id === thread);
    const s = matches[0];
    const b = matches.length === 1 && !s.closed && s.kind === 'main' && s.tracking !== 'stopped' &&
      project.sessionIds.includes(thread) ? branchByThread(project)(s) : undefined;
    const keys = [...new Set(Array.from((b?.name ?? '').toUpperCase()
      .matchAll(/(?<![A-Z0-9_])([A-Z][A-Z0-9_]*-[1-9]\d*)(?![A-Z0-9_])/g), m => m[1]))];
    const key = choice ?? watch?.key ?? (keys.length === 1 ? keys[0] : undefined);
    const binding = b && digest(threadReferenceIdentity(s,project), s.worktreePath, project.commonDir,
      project.root, project.baseBranch, b.name, config);
    const note = !allowed ? 'Choose Create and update tickets on a direct Jira connection in Plan → Trackers.'
      : !b || !b.head || b.state === 'unavailable' ? 'Choose a tracked thread with one verified feature branch.'
      : watch && (binding !== watch.binding || key !== watch.key) ? 'The thread or Jira setup changed. Turn off automatic comments and check again.'
      : !key ? 'Enter the Jira key for this branch.'
      : key.length > 100 || !ISSUE_KEY.test(key) || (keys.length && !keys.includes(key)) ? 'Choose an issue key from this branch.'
      : undefined;
    const failure = watch && this.failures.get(watch.nonce);
    const view: JiraProgressView = {enabled:(allowed && !!b) || !!watch, auto:!!watch, key, branch:b?.name, keyFixed:keys.length === 1,
      paused:!!watch && !!(note || failure),site:allowed ? String(config?.site) : undefined, note:note ?? failure};
    if (note || !config || !b || !binding || !key) return {view};
    const stamp = digest(binding, watch?.nonce, key, b.head, localTargetHead(project), b.dirty,
      s.updatedAt, s.busy, s.waiting, s.status?.status, s.tracking, b.state, b.needsYou, b.ahead);
    return {view, data:{project, session:s, branch:b, key, config, binding, stamp, watch}};
  }

  private async observe(project: Project, session: Session, branch: Branch) {
    const evidence = await this.deps.evidence(project);
    return jiraFacts(project,session,branch,{...evidence, now:this.deps.now()});
  }

  private async prepare(projectId: string, thread: string, choice?: string, autoNonce?: string) {
    const {view,data} = await this.local(projectId,thread,choice);
    if (!data || (autoNonce && autoNonce !== data.watch?.nonce)) throw Error(view.note ?? 'Automatic comments are off.');
    const {project, session, branch, config, watch, key} = data;
    const stage = (f:JiraFact) => stages(project,branch,f);
    const facts = await this.observe(project,session,branch);
    if (autoNonce && watch) {
      const history = this.store.history(watch.issue);
      // Skip even the Jira read until the local record shows a new milestone.
      if (history.pending) {
        this.failures.set(watch.nonce,history.pending.message);
        return;
      }
      if (!automatic(facts,stage,watch,history).length) return;
    }
    await this.deps.verifyRefs(project,session,branch,watch?.head);
    const {ctx,ticket} = await this.deps.target({project,baseSha:localTargetHead(project) ?? '',
      open:project.branches.filter(isOpen), settings:this.engine.settings}, config, key);
    const issue = await this.deps.read(ctx,ticket,!autoNonce);
    const id = digest(config.site,issue.id);
    const actor = digest(issue.accountId,issue.cloudId);
    if (watch && (id !== watch.issue || actor !== watch.actor)) throw Error('Jira account or issue changed. Turn off automatic comments and check again.');
    const history = this.store.history(id);
    const unposted = facts.filter(f => !history.posted.includes(f.fingerprint) && !history.withheld?.includes(f.fingerprint));
    const selected = autoNonce && watch ? automatic(unposted,stage,watch,history) : unposted;
    const pending = history.pending;
    const canAcknowledge = !!pending && !!issue.accountId && (pending.uncertain || this.deps.now()-pending.at >= 300_000);
    const blocked = (pending && (canAcknowledge ? pending.message : 'A Jira update is still being checked.')) ?? (issue.done ? 'Jira already lists this issue as ' + issue.status + '.'
      : !issue.accountId ? 'Could not verify the Jira account. Check your connection.' : undefined);
    const active = session.busy || session.waiting || branch.state === 'working' || branch.needsYou ||
      ['working','needs-you','self-waiting','unknown'].includes(session.status?.status ?? '');
    const heldStatus = history.withheldTransition === digest(issue.statusId,issue.updated);
    const transition = !blocked && !heldStatus && !active && branch.dirty === 0 && issue.transitions.length === 1 ? issue.transitions[0] : undefined;
    const comment = !blocked && selected.length ? jiraComment(selected) : undefined;
    const note = blocked ?? (session.status?.status === 'unknown' ? 'Check the thread status before finishing.'
      : active ? 'Finish the active work before moving this issue.'
      : branch.dirty ? 'Uncommitted changes remain. Review them before finishing.'
      : !transition ? 'Use Jira to change status. Nethos couldn’t verify one completion step.'
      : !comment ? (facts.length ? 'No new progress to post.' : 'No verified progress to post yet.') : undefined);
    const outstanding = branch.ahead === 0 ? undefined : !branch.ahead ? 'Commit inclusion is unknown.'
      : branch.ahead + (branch.ahead === 1 ? ' commit is' : ' commits are') + ' outside local ' + project.baseBranch + '.';
    Object.assign(view, {title:ticket.title, url:ticket.url, status:issue.status, done:issue.done, note, comment,
      paused:!!watch && !!blocked, outstanding, canAcknowledge,
      transition:transition?.to, canEnable:!watch && !blocked, receipt:history.receipt});
    const stamp = digest(data.stamp, issue, ticket.title, facts, history, comment, transition);
    return {view,data,stage,facts,ctx,ticket,issue,id,actor,history,selected,transition,comment,stamp,blocked};
  }

  private async deliver(p: NonNullable<Awaited<ReturnType<JiraProgress['prepare']>>>,
                        action: 'post'|'finish'|'enable'|'acknowledge', expires?: number) {
    const {view,data,stage,facts,ctx,ticket,issue,id,actor,history,selected,transition,comment,blocked} = p;
    const {project,session,branch,key,watch} = data;
    const guard = async () => {
      const fresh = (await this.local(project.id,session.id,key)).data;
      if (!fresh || fresh.stamp !== data.stamp ||
          digest(await this.observe(fresh.project,fresh.session,fresh.branch)) !== digest(facts)) throw changed();
      await this.deps.verifyRefs(fresh.project,fresh.session,fresh.branch,watch?.head,action === 'finish');
      if (this.stopped || (expires && this.deps.now() >= expires) ||
          (await this.local(project.id,session.id,key)).data?.stamp !== data.stamp) throw changed();
    };
    if (action === 'acknowledge') {
      if (!history.pending || !view.canAcknowledge) throw changed();
      await guard();
      const {pending, ...previous} = history;
      // A person's acknowledgement closes the uncertainty notice. It never
      // counts as a delivery receipt and cannot requeue the disputed facts.
      this.store.replace(id,history,{...previous,
        withheld:[...(history.withheld ?? []),...pending.facts],
        stages:[...new Set([...history.stages,...pending.stages])],
        withheldTransition:pending.transition ?? history.withheldTransition});
      if (watch) this.failures.delete(watch.nonce);
      return {...view,paused:false,canAcknowledge:false,note:'No update sent. The previous request will stay skipped.'};
    }
    if (blocked) throw Error(blocked);
    if (action === 'enable') {
      if (watch || !view.canEnable) throw changed();
      await guard();
      this.store.enable({project:project.id,thread:session.id,nonce:randomUUID(),key,head:branch.head!,
        binding:data.binding,issue:id,actor,baseline:facts.map(stage)});
      return {...view, auto:true, canEnable:false, note:'Automatic comments are on for future milestones.'};
    }
    if (action === 'finish' ? !transition : !comment) throw changed();
    const uncertain = 'Could not confirm the ' + (action === 'post' ? 'comment' : 'status change') +
      ' on ' + key + '. Check Jira. Nethos won’t retry this update.';
    const pending = {message:uncertain,at:this.deps.now(),
      facts:action === 'post' ? selected.map(f=>f.fingerprint) : [],
      stages:action === 'post' ? selected.map(stage) : [],
      transition:action === 'finish' ? digest(issue.statusId,issue.updated) : undefined};
    const settle = this.store.reserve(id,history,pending);
    try {
      if (action === 'finish') {
        const {status} = await this.deps.finish(ctx,ticket,issue,transition!.id,guard);
        const receipt = key + ' moved to ' + status + '.';
        settle({...history,receipt});
        if (watch && this.store.watch(project.id,session.id)?.nonce === watch.nonce)
          this.store.disable(project.id,session.id);
        return {...view,auto:false,finished:true,done:true,status,receipt,note:undefined};
      }
      const saved = await this.deps.post(ctx,ticket,issue,comment!,guard);
      const receipt = 'Jira confirmed comment ' + saved.id + ' on ' + key + '.';
      settle({...history,posted:[...history.posted,...selected.map(f=>f.fingerprint)],
        stages:[...new Set([...history.stages,...selected.map(stage)])], receipt});
      return {...view,receipt,note:undefined,comment:undefined};
    } catch (error) {
      if (error instanceof TrackerCreateNotSentError) { settle(history); throw error; }
      settle({...history,pending:{...pending,uncertain:true}});
      throw Error(uncertain);
    } finally {
      this.engine.jiraChanged(project.id);
    }
  }

  async request(project: string, thread: string, request: JiraProgressRequest): Promise<JiraProgressView> {
    if (this.stopped || !project || typeof thread !== 'string' || !thread || !request)
      throw Error('Select a current thread.');
    if (request.action === 'inspect') return (await this.local(project,thread)).view;
    if (request.action === 'disable') {
      this.store.disable(project,thread);
      return {...(await this.local(project,thread)).view, note:'Automatic comments are off.'};
    }
    const now = this.deps.now();
    for (const [token,preview] of this.previews) if (preview.expires <= now) this.previews.delete(token);
    if (request.action === 'preview') {
      if (request.key !== undefined && typeof request.key !== 'string') throw Error('Enter a Jira issue key.');
      const key = request.key?.trim().toUpperCase() || undefined;
      const prepared = await this.prepare(project,thread,key);
      if (!prepared) throw changed();
      const {data,view,stamp,blocked} = prepared;
      if (!blocked || view.canAcknowledge) {
        const token = randomUUID();
        if (this.previews.size >= 100) this.previews.delete(this.previews.keys().next().value!);
        this.previews.set(token,{project,thread,key:data.key,stamp,expires:this.deps.now()+300_000});
        view.preview = token;
      }
      return view;
    }
    if (request.action !== 'enable' && request.action !== 'post' && request.action !== 'finish' && request.action !== 'acknowledge')
      throw Error('Choose a Jira update.');
    const preview = this.previews.get(request.preview);
    this.previews.delete(request.preview);
    if (!preview || preview.project !== project || preview.thread !== thread)
      throw Error('Check the Jira issue again for a fresh preview.');
    const current = await this.prepare(project,thread,preview.key);
    if (!current || current.stamp !== preview.stamp) throw changed();
    return this.deliver(current,request.action,preview.expires);
  }

  /** One local pass per minute at most, on scan updates. This path can only post a comment. */
  async tick() {
    if (this.running || this.stopped || this.next > this.deps.now()) return;
    this.running = true;
    this.next = this.deps.now() + 60_000;
    try {
      for (const watch of this.store.watches()) {
        if (this.stopped) return;
        try {
          const p = await this.prepare(watch.project,watch.thread,watch.key,watch.nonce);
          if (!p) continue;
          if (p.issue.done || p.blocked) {
            this.failures.set(watch.nonce,p.view.note ?? 'Automatic comments paused.');
            if (p.issue.done && this.store.watch(watch.project,watch.thread)?.nonce === watch.nonce)
              this.store.disable(watch.project,watch.thread);
          } else if (p.comment) {
            await this.deliver(p,'post');
            this.failures.delete(watch.nonce);
          }
        } catch {
          this.failures.set(watch.nonce,'Automatic comments paused. Check the Jira issue and branch.');
        }
      }
    } finally { this.running = false; }
  }

  stop() { this.stopped = true; this.previews.clear(); }
}
