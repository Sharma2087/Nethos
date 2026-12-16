// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT


import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import type { Project, Session, Branch, Snapshot } from '../src/core/types';
import { JiraProgress } from '../src/core/work/jira-progress';
import { type JiraUpdateIssue } from '../src/core/work/trackers/jira-update';
import { TrackerCreateNotSentError, updateTrackerConfig, type TrackerConfig } from '../src/core/work/trackers';
import type { JiraProgressRequest } from '../src/core/work/jira-progress-types';

function fixture(t: TestContext, realGit = false) {
  const dir = mkdtempSync(path.join(tmpdir(),'jp-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const root = path.join(dir,'repo');
  const name = 'dev/app-42-add-items';
  const branch = {name, head:'a'.repeat(40), exists:true, ahead:1, dirty:0, sessionIds:['t'], state:'ready'} as Branch;
  const base = {name:'main', head:'b'.repeat(40), exists:true, isBase:true} as Branch;
  const git = (...args:string[]) => execFileSync('git',args,{cwd:dir,encoding:'utf8'}).trim();
  if (realGit) {
    git('init','-q','-b','main',root);
    git('-C',root,'commit','--allow-empty','-qm','target');
    base.head = git('-C',root,'rev-parse','HEAD');
    git('-C',root,'checkout','-qb',name);
    git('-C',root,'commit','--allow-empty','-qm','work');
    branch.head = git('-C',root,'rev-parse','HEAD');
  }
  const session = {id:'t',projectId:'p',nativeId:'original',kind:'main',tool:'codex',cwd:root,
    branch:name,worktreePath:root,updatedAt:1,lastPrompt:'private-message: merged and tested!'} as Session;
  const project = {id:'p',root,commonDir:path.join(root,'.git'),baseBranch:base.name,branches:[branch,base],
    sessionIds:[session.id],worktrees:[{path:root,branch:name,head:branch.head,exists:true}]} as Project;
  const snap = {projects:[project],sessions:[session]} as Snapshot;
  let clock = Date.now();
  const stats = {targets:0, reads:0, posts:[] as string[], finishes:0, invalidated:0, uncertain:false,
    preflight:async()=>{}};
  const engine = {settings:DEFAULT_SETTINGS, current:async()=>snap, jiraChanged:()=>{stats.invalidated++;}};
  const site = 'https://fixture.atlassian.net';
  const config: TrackerConfig = {enabled:true,projects:'APP',site,email:'dev@example.invalid',ticketAccess:'manage'};
  const issue: JiraUpdateIssue = {id:'107',key:'APP-42',canonicalId:'jira:'+site+':APP-42', status:'In progress',statusId:'3',
    accountId:'account-private',updated:'2026-12-12T12:00:00Z',done:false,transitions:[{id:'4',name:'Complete',to:'Done',toId:'5'}]};
  const common = {now:()=>clock,config:()=>config};
  const create = () => new JiraProgress(engine,dir,{
    ...common,...(!realGit && {verifyRefs:async()=>{}}),
    target:async (base,config,key) => {
      stats.targets++;
      if (key !== issue.key) throw Error('Outside scope');
      return {ctx:{...base,config,secret:'fake-token'}, ticket:{id:key,title:'Shopping list',status:'active',rawStatus:'In progress',
        depends:[],jiraIssueId:issue.id,canonicalId:issue.canonicalId}};
    },
    read:async (_ctx,_ticket,transitions) => {
      stats.reads++;
      return {...issue,transitions:transitions ? issue.transitions : []};
    },
    post:async (_ctx,_ticket,_issue,text,guard) => {
      await stats.preflight();
      try { await guard!(); } catch { throw new TrackerCreateNotSentError('Changed before dispatch'); }
      stats.posts.push(text);
      if (stats.uncertain) throw Error('connection interrupted');
      return {id:'99'};
    },
    finish:async (_ctx,_ticket,_issue,id,guard) => {
      await guard!();
      assert.equal(id,'4');
      stats.finishes++;
      issue.done = true;
      return {status:'Done'};
    },
  });
  let app = create();
  const call = (r:JiraProgressRequest) => app.request('p','t',r);
  const token = async () => (await call({action:'preview'})).preview!;
  const enable = async () => call({action:'enable',preview:await token()});
  const tick = async () => { clock+=61_000; await app.tick(); };
  return {stats,config,issue,branch,project,session,call,enable,token,tick,create,dir,git,root,engine,common,
    advance:()=>{clock+=300_001;},restart:()=>{app.stop();app=create();}};
}

test('updates are opt-in and never inherited from read, create, docs or the Codex connector', async t => {
  const {config,call,stats} = fixture(t);
  assert.equal(updateTrackerConfig('jira',undefined,config).ticketAccess,'manage');
  assert.throws(()=>updateTrackerConfig('linear',undefined,{enabled:true,ticketAccess:'manage'}));
  for (const patch of [{ticketAccess:'read'},{ticketAccess:'create'},{enabled:false},{enabled:true,ticketAccess:'manage',jiraSource:'codex'}]) {
    Object.assign(config,patch);
    assert.equal((await call({action:'inspect'})).enabled,false);
    await assert.rejects(call({action:'preview'}));
  }
  assert.equal(stats.targets,0);
});

test('only an unambiguous tracked branch suggests an issue, separate from thread claims',async t=>{
  const {stats,call,session,branch,project} = fixture(t);
  assert.equal((await call({action:'inspect'})).key,'APP-42');
  assert.equal(stats.reads,0);
  await assert.rejects(call({action:'preview',key:'APP-9'}));
  branch.name=session.branch=project.worktrees[0].branch='dev/APP-42-APP-19';
  assert.equal((await call({action:'inspect'})).key,undefined);
  await assert.rejects(call({action:'preview'}));
  const preview = await call({action:'preview',key:'app-42'});
  assert.equal(preview.comment,'Local branch tip is commit aaaaaaaaaaaa.');
  assert.doesNotMatch(JSON.stringify(preview),/fake-token|private-message|account-private/);
  session.reportedBranch='dev/APP-123';
  await assert.rejects(call({action:'preview',key:'APP-42'}));
  assert.equal(stats.reads,1);
});

test('preview is short lived, bound to the issue, thread, workflow and live local Git tips',async t=>{
  const {call,token,session,issue,advance,config,stats,git,root} = fixture(t,true);
  for (const change of [advance,()=>{session.updatedAt++;},()=>{issue.accountId='another';},
    ()=>{issue.id='108';},()=>{issue.updated+='X';},()=>{config.periods='current';},
    ()=>{issue.transitions[0].id='6';},()=>git('-C',root,'commit','--allow-empty','-qm','new work')]) {
    const preview = await token();
    change();
    await assert.rejects(call({action:'post',preview}));
    await assert.rejects(call({action:'post',preview}));
  }
  assert.deepEqual(stats.posts,[]);
});

test('a comment is sent exactly as previewed, deduplicated after restart and never inferred as Done',async t=>{
  const {call,restart,stats} = fixture(t);
  const v = await call({action:'preview'});
  const post = {action:'post' as const,preview:v.preview!,text:'forged text'};
  const results = await Promise.allSettled([call(post),call(post)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.deepEqual(stats.posts,[v.comment]);
  assert.equal(stats.finishes,0);
  assert.equal(stats.invalidated,1);
  restart();
  const next = await call({action:'preview'});
  assert.equal(next.comment,undefined);
  assert.match(next.receipt!,/confirmed comment 99/);
  await assert.rejects(call({action:'post',preview:next.preview!}));
});

test('enable starts from the current facts, skips churn, posts the next milestone once and never moves status',async t=>{
  const {call,restart,stats,tick,enable,branch,dir,project} = fixture(t);
  assert.equal((await enable()).auto,true);
  const watch = path.join(dir,'watches');
  assert.doesNotMatch(readFileSync(path.join(watch,readdirSync(watch)[0]),'utf8'),/fake-token|private-message|account-private/);
  restart();
  const reads=stats.reads;
  branch.head=project.worktrees[0].head='c'.repeat(40);
  await tick();
  assert.equal(stats.reads,reads);
  branch.ahead=0;
  await tick();
  restart();
  await tick();
  assert.deepEqual(stats.posts,['Local target history contains commit cccccccccccc.']);
  assert.equal(stats.finishes,0);
  assert.equal((await call({action:'disable'})).auto,false);
  assert.equal((await call({action:'inspect'})).auto,false);
});

test('stopping, switching issues, account changes and revoking consent block background writes',async t=>{
  for (const change of ['stop','account','issue','setup','preflight','disable','closed']) {
    const {enable,stats,issue,config,session,call,tick,branch} = fixture(t);
    await enable();
    branch.ahead=0;
    if (change==='stop') session.tracking='stopped';
    if (change==='account') issue.accountId='someone-else';
    if (change==='issue') issue.id='109';
    if (change==='setup') config.projects='OPS';
    if (change==='preflight') stats.preflight=async()=>{await call({action:'disable'});};
    if (change==='disable') await call({action:'disable'});
    if (change==='closed') issue.done=true;
    await tick();
    assert.deepEqual(stats.posts,[],change);
    assert.equal(stats.finishes,0);
  }
});

test('an interrupted write stays unconfirmed and cannot be repeated on another pass or restart',async t=>{
  const {enable,stats,branch,restart,tick,call} = fixture(t);
  await enable();
  branch.ahead=0;
  stats.uncertain=true;
  await tick();
  restart();
  await tick();
  assert.equal(stats.posts.length,1);
  const v=await call({action:'preview'});
  assert.match(v.note!,/won’t retry/);
  assert.equal(v.canAcknowledge,true);
  assert.equal(v.comment,undefined);
  assert.equal(v.receipt,undefined);
  await assert.rejects(call({action:'post',preview:v.preview!}));
  const ack=await call({action:'acknowledge',preview:(await call({action:'preview'})).preview!});
  assert.equal(ack.receipt,undefined);
  restart();
  await tick();
  const cleared=await call({action:'preview'});
  assert.equal(cleared.comment,undefined);
  assert.equal(cleared.canAcknowledge,false);
  assert.equal(stats.posts.length,1);
  assert.equal(stats.finishes,0);
});

test('two independent windows cannot deliver the same milestone concurrently',async t=>{
  const {create,stats,call,token} = fixture(t);
  const other = create();
  const p1 = await token();
  const p2 = await other.request('p','t',{action:'preview'});
  const results=await Promise.allSettled([call({action:'post',preview:p1}),other.request('p','t',{action:'post',preview:p2.preview!})]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(stats.posts.length,1);
});

test('Done requires a fresh, explicit choice on an idle branch with one eligible transition', async t=>{
  const {session,branch,issue,stats,token,call,tick,enable} = fixture(t);
  session.busy=true;
  await assert.rejects(call({action:'finish',preview:await token()}));
  session.busy=false;
  branch.dirty=1;
  assert.equal((await call({action:'preview'})).transition,undefined);
  branch.dirty=0;
  issue.transitions.push({...issue.transitions[0],id:'9'});
  assert.equal((await call({action:'preview'})).transition,undefined);
  issue.transitions.pop();
  await enable();
  await tick();
  assert.equal(stats.finishes,0);
  const preview=await token();
  const result=await call({action:'finish',preview});
  assert.equal(result.finished,true);
  assert.equal(result.status,'Done');
  assert.equal(result.auto,false);
  await assert.rejects(call({action:'finish',preview}));
  assert.equal(stats.finishes,1);
  assert.deepEqual(stats.posts,[]);
});


test('a last-minute local edit prevents finishing a previously clean branch',async t=>{
  const {token,root,call,stats} = fixture(t,true);
  const preview = await token();
  writeFileSync(path.join(root,'unsaved-work'),'test');
  await assert.rejects(call({action:'finish',preview}));
  assert.equal(stats.finishes,0);
});

test('end to end with a temporary Git checkout and simulated Jira Cloud, including loss of scope',async t=>{
  const {dir,engine,config,branch,project,root,git} = fixture(t,true);
  const direct = updateTrackerConfig('jira',undefined,config);
  const app = new JiraProgress(engine,dir,{config:()=>direct});
  const api = String(config.site)+'/rest/api/3/';
  const item=api+'issue/107';
  const story={id:'10',name:'Story',hierarchyLevel:0};
  const issue={key:'APP-42',id:'107',fields:{project:{id:'123',key:'APP',name:'Application'},issuetype:story,
    status:{id:'1',name:'Open',statusCategory:{key:'new'}},updated:'2026-12-02T03:00:00Z',
    summary:'Review receipts',resolution:null,issuelinks:[],subtasks:[]}};
  const done={id:'2',name:'Done',statusCategory:{key:'done'}};
  let visible=true;
  let failRead=false;
  const mutations:string[]=[];
  let posted:unknown;
  const previous=process.env.JIRA_API_TOKEN;
  process.env.JIRA_API_TOKEN='example-only';
  t.after(()=>{if (previous===undefined) delete process.env.JIRA_API_TOKEN; else process.env.JIRA_API_TOKEN=previous;});
  const reply=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status});
  t.mock.method(globalThis,'fetch',async (url: string,init:RequestInit)=>{
    if (url===api+'field') return reply([]);
    if (url===api+'issuetype') return reply([story,{id:'20',name:'Epic',hierarchyLevel:1}]);
    if (url===api+'search/jql') {
      if (failRead) return reply({},403);
      const {jql}=JSON.parse(String(init.body));
      const issues=visible && jql.startsWith('issuetype in ') ? [issue] : [];
      return reply({issues,isLast:true});
    }
    if (url===api+'myself') return reply({accountId:'sample'});
    if (url.startsWith(item+'?fields=')) return reply(issue);
    if (url.startsWith(item+'/transitions?')) return reply({transitions:[{id:'55',name:'Mark as done',to:done,fields:{},hasScreen:false}]});
    if (url===item+'/comment/77') return reply({id:'77',body:posted});
    if (init.method==='POST' && url===item+'/comment') {
      mutations.push(url);
      posted=JSON.parse(String(init.body)).body;
      return reply({id:'77'},201);
    }
    if (init.method==='POST' && url===item+'/transitions') {
      mutations.push(url);
      assert.deepEqual(JSON.parse(String(init.body)),{transition:{id:'55'}});
      issue.fields.status=done;
      return new Response(null,{status:204});
    }
    throw Error('Unexpected Jira request');
  });
  const run=(r:JiraProgressRequest)=>app.request('p','t',r);
  const preview=await run({action:'preview'});
  assert.equal(preview.title, 'Review receipts');
  assert.equal(preview.transition,'Done');
  assert.equal(mutations.length,0);
  failRead=true;
  await assert.rejects(run({action:'post',preview:preview.preview!}),/full scope/);
  failRead=false;
  const v=await run({action:'preview'});
  visible=false;
  await assert.rejects(run({action:'post',preview:v.preview!}),/current Jira scope/);
  assert.equal(mutations.length,0);
  visible=true;
  const comment=await run({action:'preview'});
  const receipt=await run({action:'post',preview:comment.preview!});
  assert.match(receipt.receipt!,/77/);
  assert.equal((posted as any).content[0].content[0].text,comment.comment);
  assert.equal(issue.fields.status.name,'Open');
  // A new local inclusion event can be announced without a second per-commit post.
  await run({action:'enable',preview:(await run({action:'preview'})).preview!});
  git('-C',root,'branch','-f','main',branch.head!);
  project.branches[1].head=branch.head;
  branch.ahead=0;
  await app.tick();
  assert.match((posted as any).content[0].content[0].text,/Local target history contains commit/);
  assert.equal(issue.fields.status.name,'Open');
  const finish=await run({action:'finish',preview:(await run({action:'preview'})).preview!});
  assert.equal(finish.finished,true);
  assert.equal(finish.status,'Done');
  assert.deepEqual(mutations,[item+'/comment',item+'/comment',item+'/transitions']);
  assert.equal((await run({action:'preview'})).preview,undefined);
});
