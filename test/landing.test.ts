// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CombinedChecks } from '../ui/src/views/CombinedChecks';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Project, Session, Snapshot } from '../src/core/types';
import { emptyPolicy, observeLanding, validatePolicy } from '../src/core/landing/plan';
import { observeGitLab } from '../src/core/landing/gitlab';
import { localHeads } from '../src/core/landing/git';
import { landingBrief } from '../src/core/landing/memory';
import { requestedOrder, suggestedSteps } from '../src/core/landing/progress';
import { LandingPlans } from '../src/core/landing/store';
import { judgeCommit } from '../src/core/health/branches';

function fixture(t:{after:(callback:()=>void)=>void}) {
  const area=realpathSync(mkdtempSync(path.join(os.tmpdir(),'nethos-landing-case-')));
  t.after(()=>rmSync(area,{recursive:true,force:true}));
  const root=path.join(area,'service');
  mkdirSync(root);
  const git=(...args:string[])=>execFileSync('git',['-C',root,'-c','user.name=Fixture','-c','user.email=qa@example.invalid','-c','core.hooksPath=/dev/null','-c','commit.gpgsign=false',...args],{encoding:'utf8'}).trim();
  git('init','-q','-b','main');
  function file(name:string,body:string){mkdirSync(path.dirname(path.join(root,name)),{recursive:true});writeFileSync(path.join(root,name),body);}
  function rev(id:string,parent?:string){file('db/versions/'+id+'.py',"revision: str = '"+id+"'\ndown_revision = "+(parent?"'"+parent+"'":'None')+'\n');}
  const commit=(name:string)=>{git('add','.');git('commit','-qm',name);return git('rev-parse','HEAD');};
  rev('base');file('mode.txt','initial\n');commit('base');git('branch','production');
  git('switch','-qc','schema');rev('expand','base');file('mode.txt','schema\n');const schema=commit('schema');
  git('switch','-qc','consumer','main');rev('apply','expand');file('mode.txt','consumer\n');commit('consumer');
  git('switch','-qc','metrics','main');rev('metrics','base');commit('metrics');git('switch','-q','main');
  const project={id:root,root,commonDir:root+'/.git',baseBranch:'main',branches:[],name:'Meridian',slug:'meridian',remotes:[],sessionIds:[]} as unknown as Project;
  const policy={...emptyPolicy,production:'production',order:['schema','consumer','metrics'],goal:'Ship payments',watch:true};
  const session={id:'codex:qa',title:'Implement schema',tool:'codex',kind:'main',branch:'schema',projectId:root,status:{status:'needs-you',seenAt:Date.now()}} as Session;
  const snap={projects:[project],sessions:[session,{...session,projectId:'other',id:'unrelated'}]} as Snapshot;
  return {area,root,git,rev,commit,file,project,policy,schema,snap,engine:{current:async()=>snap,observedWork:async()=>undefined}};
}

test('a real landing rehearsal stops at a conflict, distinguishes migration order and scopes active threads',async t=>{
  const f=fixture(t);
  const before=f.git('show-ref');
  const v=await observeLanding(f.project,f.snap.sessions,f.policy);
  assert.deepEqual(v.rows.map(r=>r.rehearsal.state),['clean','conflict','waiting']);
  assert.deepEqual(v.rows[1].rehearsal.paths,['mode.txt']);
  assert.deepEqual(v.rows[0].threads.map(a=>a.id),['codex:qa']);
  assert.match(v.facts['Threads on schema'],/needs-you/);
  assert.match(v.rows[0].concerns.join(' '),/Parallel migration heads/);
  assert.ok(!v.rows[1].concerns.join(' ').includes('Land schema first'));
  const other=await observeLanding(f.project,[],{...f.policy,order:['consumer','schema']});
  assert.match(other.rows[0].concerns.join(' '),/Land schema first/);
  const missing=await observeLanding(f.project,[],{...f.policy,order:['consumer']});
  assert.match(missing.next,/Missing migration parent expand/);
  assert.deepEqual(v.rows[0].migrations.files.map(m=>m.version),['expand']);
  assert.equal(f.git('show-ref'),before);
  assert.equal(f.git('status','--porcelain'),'');
  await assert.rejects(async()=>validatePolicy({...f.policy,order:['missing']},f.project,await localHeads(f.project),emptyPolicy),/local feature/);
});

test('review survives restart, a moved target invalidates actions, and conflict resolution uses a self-contained checkout',async t=>{
  const f=fixture(t);
  const dir=path.join(f.area,'cross-over');
  const plan=new LandingPlans(dir,f.engine);
  await plan.act(f.root,{action:'save',policy:f.policy,revision:0});
  const v=await plan.act(f.root,{action:'refresh',revision:1});
  assert.ok(v.observed);
  await plan.act(f.root,{action:'review',revision:1,key:v.observed.key,note:'Mobile QA must pass.'});
  await assert.rejects(plan.act(f.root,{action:'save',revision:1,policy:f.policy}),/another window/);
  const restarted=new LandingPlans(dir,f.engine);
  assert.equal((await restarted.view(f.root)).review?.note,'Mobile QA must pass.');
  f.file('late','base moved');f.commit('move base');
  await assert.rejects(restarted.act(f.root,{action:'checkout',revision:2,key:v.observed.key}),/evidence changed/);
  assert.ok(!existsSync(path.join(dir,'checkouts')));
  const newView=await restarted.view(f.root);
  assert.ok(newView.changes.includes('Integration base'));
  const refs=f.git('show-ref');
  const out=await restarted.act(f.root,{action:'checkout',revision:2,key:newView.observed!.key});
  assert.equal(out.checkout?.conflict,'consumer');
  assert.equal(f.git('show-ref'),refs);
  assert.equal(f.git('status','--porcelain'),'');
  const checkout=out.checkout!.path;
  const local=(...args:string[])=>execFileSync('git',['-C',checkout,...args],{encoding:'utf8'}).trim();
  assert.equal(local('branch','--show-current'),'integration/review');
  assert.match(local('status','--porcelain'),/UU mode.txt/);
  assert.equal(local('remote'), '');
  assert.equal(local('rev-parse','input/1'),f.schema);
  assert.ok(!existsSync(path.join(checkout,'.git/objects/info/alternates')));
  local('fsck','--connectivity-only');
  assert.equal((await restarted.act(f.root,{action:'checkout',revision:2,key:newView.observed!.key})).checkout?.path,checkout);
  assert.equal(readdirSync(path.join(dir,'checkouts')).length,1);
  assert.equal(readFileSync(path.join(f.root,'mode.txt'),'utf8'),'initial\n');
});

test('watch is opt-in, persists after restart, and a removed reference stays visible',async t=>{
  const f=fixture(t);
  const plan=new LandingPlans(path.join(f.area,'app'),f.engine);
  await plan.act(f.root,{action:'save',revision:0,policy:{...f.policy,watch:false}});
  await plan.tick();assert.equal((await plan.view(f.root)).observed,undefined);
  await plan.act(f.root,{action:'save',revision:1,policy:f.policy});
  f.git('branch','-D','schema');
  await plan.tick();
  const v=await plan.view(f.root);
  assert.equal(v.observed?.rows[0].rehearsal.state,'unknown');
  assert.equal(v.observed?.rows[1].rehearsal.state,'waiting');
  await assert.rejects(plan.act(f.root,{action:'checkout',revision:2,key:v.observed!.key}),/missing branch/);
});

test('GitLab resolves the project, source, target, train and environment independently',async()=>{
  const sha='1'.repeat(40), combined='2'.repeat(40), base='3'.repeat(40);
  const target={host:'gitlab.example.invalid',provider:'gitlab',remote:'gitlab',project:'team/payments'};
  const mr={iid:7,state:'opened',source_branch:'schema',target_branch:'main',source_project_id:2,target_project_id:2,sha,detailed_merge_status:'ci_still_running',head_pipeline:{sha,status:'success'}};
  const train={id:24,status:'fresh',target_branch:'main',merge_request:{project_id:2,iid:7},pipeline:{project_id:2,id:99,sha:combined,status:'running'}};
  const get=async <T>(url:string):Promise<T>=>{
    const value=url===''?{id:2}:url.startsWith('/repository/branches/')?{commit:{id:base}}:url.startsWith('/merge_requests?')?[{...mr,source_project_id:88},mr]:
      url==='/merge_requests/7'?mr:url.startsWith('/merge_trains/main?')?[train]:url.startsWith('/merge_trains/')?train:url.startsWith('/deployments?')?[{environment:{name:'production'},id:5,sha:base,status:'failed'}]:undefined;
    assert.ok(value);return value as T;
  };
  const read=()=>observeGitLab(target,'main',[{branch:'schema',head:sha}],'production','release',get);
  const view=await read();
  assert.equal(view.gates[0].source,'success');
  assert.deepEqual(view.gates[0].train,{id:99,state:'running',sha:combined});
  assert.equal(view.deployment?.state,'failed');
  assert.equal(view.productionHead,base);
  let queueReads=0;
  const moved=await observeGitLab(target,'main',[{branch:'schema',head:sha}],'','release',async <T>(url:string):Promise<T>=>{
    if (url.startsWith('/merge_trains/main?') && ++queueReads===2) return [] as T;
    return get<T>(url);
  });
  assert.equal(moved.gates[0].train,undefined);
  assert.match(moved.queueIssue!,/Refresh the merge train/);
  train.status='stale';assert.equal((await read()).gates[0].train,undefined);
  mr.sha=base;assert.match((await read()).gates[0].issue!,/revisions differ/);
  mr.source_project_id=88;assert.match((await read()).gates[0].issue!,/No matching/);
  assert.equal(judgeCommit('gitlab',[{id:'1',status:'skipped',sha,at:1}]).verdict,'unknown');
});


test('shared project memory is opt-in and expires when a tracked input moves or a check ages out',async t=>{
  const f=fixture(t), dir=path.join(f.area,'app');
  const plans=new LandingPlans(dir,f.engine);
  await plans.act(f.root,{action:'save',revision:0,policy:f.policy});
  assert.equal(landingBrief(f.project,dir),undefined);
  await plans.act(f.root,{action:'save',revision:1,policy:{...f.policy,share:true}});
  const v=await plans.act(f.root,{action:'refresh',revision:2});
  const refs=await localHeads(f.project);
  f.project.branches=[...refs].map(([name,head])=>({name,head,exists:true})) as Project['branches'];
  assert.match(landingBrief(f.project,dir)!,/Observed .*schema/);
  assert.match(landingBrief(f.project,dir,v.observed!.at+610000)!,/need refreshing/);
  f.project.branches.find(b=>b.name==='main')!.head='7'.repeat(40);
  assert.match(landingBrief(f.project,dir)!,/need refreshing/);
  assert.equal(landingBrief({...f.project,id:'other'},dir),undefined);
  plans.stop();
});

test('a clean Git rehearsal exposes base and production migration divergence and duplicate revision IDs',async t=>{
  const f=fixture(t);
  f.rev('base_fix','base');f.commit('Base gained a migration');
  f.git('switch','-q','production');f.rev('emergency','base');f.commit('Production fix');f.git('switch','-q','main');
  const policy={...f.policy,order:['schema']};
  const obs=await observeLanding(f.project,[],policy);
  assert.equal(obs.rows[0].rehearsal.state,'clean');
  assert.match(obs.rows[0].concerns.join(' '),/Parallel migration heads with the production branch/);
  assert.match(obs.rows[0].concerns.join(' '),/already has a child on main \(base_fix\)/);
  assert.equal(obs.productionDrift?.files[0].version,'emergency');
  assert.equal(obs.pendingPromotion?.files[0].version,'base_fix');
  f.file('db/versions/older.py',"revision = 'expand'\ndown_revision = 'base_fix'\n");f.commit('Base claims the same identifier');
  const next=await observeLanding(f.project,[],policy);
  assert.match(next.next,/Revision expand already exists|Parallel migration heads/);
  assert.match(next.rows[0].concerns.join(' '),/already exists on main at db\/versions\/older.py/);
});

test('a release advances from source to base to production and requires matching deployment evidence',async t=>{
  const f=fixture(t);
  f.project.remotes=[{name:'gitlab',url:'https://forge.example.invalid/team/harbor.git'}];
  const policy={...f.policy,forge:'https://forge.example.invalid/team/harbor',order:['schema'],environment:'prod'};
  let production=f.git('rev-parse','production');
  let deployment='0'.repeat(40);
  const inspect=()=>observeLanding(f.project,[],policy,undefined,async()=>({
    targetHead:f.git('rev-parse','main'),productionHead:production,
    projectId:2,gates:[{branch:'schema',request:6,source:'success',...(!f.git('branch','--contains','schema','--list','main') ? {state:'opened' as const}:{state:'merged' as const,mergedSha:f.git('rev-parse','main')}),train:{id:2,state:'running',sha:'a'.repeat(40)}}],queue:[6],
    deployment:{id:99,sha:deployment,state:'success'},
  }));
  assert.match((await inspect()).next,/Wait for the merge-train/);
  f.git('merge','--no-ff','schema','-m','Land expanded schema');
  const landed=await inspect();
  assert.equal(landed.rows[0].landed,true);
  assert.equal(landed.promotion?.state,'clean');
  assert.match(landed.next,/Review production promotion/);
  f.git('branch','-f','production','main');
  assert.match((await inspect()).next,/verify the local integration and production/i);
  production=f.git('rev-parse','production');
  assert.match((await inspect()).next,/Verify its deployment/);
  deployment=production;
  assert.match((await inspect()).next,/successful deployment/);
});

test('build failure and unknown simulation results can be retried and identical SHAs with renamed branches retain the right labels',async()=>{
  const {simulate}=await import('../src/core/work/integration');
  let fail=true;
  const sha='e'.repeat(40);
  const sb={done:async()=>{},git:async(args:string[])=>args[0]==='commit-tree' && fail ? {code:1,stdout:'',stderr:'fixture'}:{code:0,stdout:args[0]==='merge-tree' ? sha+'\0' : sha,stderr:''}};
  const step={head:'f'.repeat(40),branch:'one'};
  assert.equal((await simulate(sb,sha,[step])).get('one'),undefined);
  fail=false;
  assert.deepEqual((await simulate(sb,sha,[step])).get('one'),{files:[]});
  assert.ok((await simulate(sb,sha,[{...step,branch:'two'}])).has('two'));
});

import {matchesCheck, pendingCheck, recordCheck} from '../src/core/landing/combined';
test('manual counterexample binds to the exact combined tree and ordered prefix',async t=>{
  const f=fixture(t);
  const plans=new LandingPlans(f.area,f.engine);
  const policy={...f.policy,order:['schema','metrics'],watch:false,share:true};
  const act=(a:Parameters<typeof plans.act>[1])=>plans.act(f.project.id,a);
  await act({action:'save',revision:0,policy});
  const state=await act({action:'refresh',revision:1});
  const obs=state.observed!;
  const draft={through:2,name:'Legacy client',example:'Send v1 header',baseline:'200',observed:'401',result:'reproduced' as const};
  const updated=await act({action:'combined',revision:1,key:obs.key,draft});
  const proof=updated.checks![0];
  assert.equal(proof.tree,obs.rows[1].rehearsal.tree);
  assert.match(proof.tree,/^[0-9a-f]{40,64}$/);
  assert.equal(proof.result,'reproduced');
  assert.match(updated.observed!.next,/Review Combined checks through step 2/);
  assert.ok(!updated.observed!.next.includes(draft.observed));
  f.project.branches=[...await localHeads(f.project)].map(([name,head])=>({name,head,exists:true})) as Project['branches'];
  const handoff=landingBrief(f.project,f.area,Date.now(),'metrics')!;
  assert.match(handoff,/Review Combined checks through step 2/);
  assert.ok(!handoff.includes(draft.observed));
  const rerun=recordCheck(obs,{...draft,observed:'200',result:'passed'},Date.now());
  assert.equal(pendingCheck(obs,[rerun,proof]),undefined);
  assert.equal(pendingCheck(obs,[{...rerun,example:'Send v2 header'},proof]),proof);
  assert.equal(pendingCheck({...obs,baseHead:'changed'},[proof]),undefined);
  assert.ok(matchesCheck(obs,proof));
  assert.equal(matchesCheck({...obs,baseHead:'new'},proof),false);
  assert.equal(matchesCheck({...obs,rows:[...obs.rows].reverse()},proof),false);
  const first=recordCheck(obs,{...draft,through:1},Date.now());
  f.git('switch','-q','metrics');f.file('counter','changed');f.commit('another change');
  await assert.rejects(act({action:'combined',revision:2,key:obs.key,draft}),/evidence changed/);
  const moved=await plans.view(f.project.id);
  assert.equal(matchesCheck(moved.observed!,proof),false);
  assert.equal(matchesCheck(moved.observed!,first),true);
  assert.throws(()=>recordCheck(obs,{...draft,observed:''},Date.now()));
  assert.throws(()=>recordCheck(obs,{...draft,through:3},Date.now()));
});

test('Combined checks keep open findings visible and separate stale results from the current order', async t => {
  const f = fixture(t);
  const o = await observeLanding(f.project, [], {...f.policy, order:['schema','metrics']});
  const finding = recordCheck(o, {
    name:'Legacy client', through:2, example:'Send v1 header', baseline:'200', observed:'401', result:'reproduced',
  }, 1);
  const other = recordCheck(o, {...finding, example:'Send v2 header', observed:'200', result:'passed'}, 2);
  const render = (checks: typeof finding[], current = true) => renderToStaticMarkup(
    createElement(CombinedChecks, {o, checks, busy:false, current, save:async () => false}),
  );
  const html = render([other, finding]);
  assert.match(html, /Needs review · step 2 of 2/);
  assert.match(html, /Record rerun/);
  assert.ok(html.indexOf('Send v1 header') < html.indexOf('Other manual results'));
  assert.match(html, /<dd>200<\/dd>.*<dd>401<\/dd>/);
  const stale = render([other], false);
  assert.match(stale, /Recheck branches/);
  assert.match(stale, /Earlier evidence/);
  assert.doesNotMatch(stale, /Matches observed inputs|Record rerun|data-result="passed"/);
  const partial = render([recordCheck(o, {...other, through:1}, 3)]);
  assert.match(partial, /Record a test for all 2 steps/);
  assert.match(partial, /Matches observed inputs/);
  const cleared = render([{...other, example:finding.example}, finding]);
  assert.doesNotMatch(cleared, /Needs review|Record rerun/);
  assert.match(cleared, /Manual result · full order/);
  const editor = render([]);
  assert.ok(editor.includes(finding.tree));
  assert.match(editor, /Verify checkout/);
  assert.match(editor, /<textarea.*<textarea/);
});

test('squash landing survives a restart and branch deletion, and base CI gates the next lane',async t=>{
  const f=fixture(t),dir=path.join(f.area,'state');
  f.project.remotes=[{name:'gitlab',url:'https://forge.example.invalid/team/harbor.git'}];
  const policy={...f.policy,forge:'https://forge.example.invalid/team/harbor',production:'',order:['schema','metrics'],waitForCI:true,share:true};
  const metrics=f.git('rev-parse','metrics');
  let merged='',status='running',offline=false;
  const forge:typeof observeGitLab=(target,base,steps,environment,production)=>observeGitLab(target,base,steps,environment,production,async <T>(url:string):Promise<T>=>{
    if(offline)throw Error('GitLab offline');
    const tickets=[{iid:5,source_branch:'schema',sha:f.schema,state:merged?'merged':'opened',squash_commit_sha:merged||null},
      {iid:6,source_branch:'metrics',sha:metrics,state:'opened',detailed_merge_status:'not_approved'}]
      .map(m=>({...m,source_project_id:13,target_project_id:13,target_branch:'main'}));
    if(url==='')return {id:13} as T;
    if(url==='/repository/branches/main')return {commit:{id:f.git('rev-parse','main')}} as T;
    if(url.startsWith('/merge_requests?'))return tickets.filter(m=>m.source_branch===new URLSearchParams(url.split('?')[1]).get('source_branch')) as T;
    if(url.startsWith('/merge_requests/'))return tickets.find(m=>url==='/merge_requests/'+m.iid) as T;
    if(url.startsWith('/merge_trains/main?'))return [] as T;
    const pipeline={project_id:13,sha:merged,ref:base,source:'push',id:99,status,tag:false};
    if(url.startsWith('/pipelines?'))return [pipeline] as T;
    if(url==='/pipelines/99')return pipeline as T;
    throw Error('Unexpected request');
  });
  const plans=new LandingPlans(dir,f.engine,forge);
  await plans.act(f.root,{action:'save',policy,revision:0});
  const refresh={action:'refresh',revision:1} as const;
  const initial=await plans.act(f.root,refresh);
  assert.equal(initial.observed!.forge!.gates[0].request,5);
  plans.stop();
  f.git('merge','--squash','schema');
  merged=f.commit('Import schema changes as one commit');
  assert.notEqual(merged,f.schema);
  f.git('branch','-D','schema');
  const resumed=new LandingPlans(dir,f.engine,forge);
  offline=true;
  const outage=await resumed.act(f.root,refresh);
  assert.ok(outage.observed?.forge?.issue);
  assert.equal(outage.observed?.rows[0].landed,false);
  offline=false;
  const waiting=(await resumed.act(f.root,refresh)).observed!;
  assert.equal(waiting.rows[0].head,undefined);
  assert.equal(waiting.rows[0].landedRevision,merged);
  assert.equal(waiting.rows[0].rehearsal.state,'included');
  assert.equal(waiting.rows[1].rehearsal.state,'clean');
  assert.match(waiting.next,/Wait for the base pipeline/);
  assert.equal(waiting.focusBranch,'schema');
  const refs=await localHeads(f.project);
  f.project.branches=[...refs].map(([name,head])=>({name,head,exists:true})) as Project['branches'];
  assert.match(landingBrief(f.project,dir,Date.now(),'metrics')!,/Wait for step 1/);
  status='failed';
  const failed=(await resumed.act(f.root,refresh)).observed!;
  assert.notEqual(failed.key,waiting.key);
  assert.match(failed.next,/failed base pipeline/);
  status='success';
  const next=(await resumed.act(f.root,refresh)).observed!;
  assert.equal(next.focusBranch,'metrics');
  // The successful pipeline unlocks inspection of the next lane. Its
  // independent migration is still a sibling of the one that just landed.
  assert.match(next.next,/Review the resulting migration heads/);
  assert.equal(next.forge?.gates[1].mergeStatus,'not_approved');
  assert.doesNotMatch(landingBrief(f.project,dir,Date.now(),'metrics')!,/Wait for step 1/);
  const checkout=(await resumed.act(f.root,{action:'checkout',revision:1,key:next.key})).checkout!;
  assert.equal(execFileSync('git',['-C',checkout.path,'rev-parse','input/1'],{encoding:'utf8'}).trim(),merged);
  assert.equal(f.git('rev-parse','main'),merged);
  resumed.stop();
});


test('a saved landing target cannot change during checks, watch or check-in without a new save',async t=>{
  const f=fixture(t), plans=new LandingPlans(f.area,f.engine);
  const policy={...f.policy,order:['schema'],share:true};
  await plans.act(f.root,{action:'save',revision:0,policy});
  f.project.baseBranch='schema';
  await plans.tick();
  assert.equal((await plans.view(f.root)).observed,undefined);
  await assert.rejects(plans.act(f.root,{action:'refresh',revision:1}),/base changed/);
  assert.equal(landingBrief(f.project,f.area),undefined);
  await assert.rejects(plans.act(f.root,{action:'save',revision:1,policy:{...policy,base:'schema'}}),/distinct/);
  f.project.baseBranch='consumer';
  await assert.rejects(plans.act(f.root,{action:'save',revision:1,policy:{...policy,base:'main'}}),/base changed/);
  await plans.act(f.root,{action:'save',revision:1,policy:{...policy,base:'consumer'}});
  assert.equal((await plans.act(f.root,{action:'refresh',revision:2})).observed?.base,'consumer');
});

test('manual evidence supersedes a prior note, branch scope and thread expiry apply separately',async t=>{
  const f=fixture(t),plans=new LandingPlans(f.area,f.engine);
  const act=(a:Parameters<typeof plans.act>[1])=>plans.act(f.root,a);
  const policy={...f.policy,order:['schema'],share:true};
  f.project.branches=[...await localHeads(f.project)].map(([name,head])=>({name,head,exists:true})) as Project['branches'];
  await act({action:'save',revision:0,policy});
  const o=(await act({action:'refresh',revision:1})).observed!;
  const key=o.key;
  await act({action:'review',revision:1,key,note:'Proceed with rollout'});
  assert.match(landingBrief(f.project,f.area,Date.now(),'schema')!,/Proceed/);
  assert.match(landingBrief(f.project,f.area,o.nextUntil!+1,'schema')!,/need refreshing/);
  for(const other of ['consumer',''])assert.equal(landingBrief(f.project,f.area,Date.now(),other),'Landing goal · Ship payments');
  const draft={through:1,name:'client',example:'legacy header',baseline:'200',observed:'401',result:'failed' as const};
  const updated=await act({action:'combined',revision:2,key,draft});
  assert.deepEqual(updated.changes,['Combined checks']);
  const scope=()=>landingBrief(f.project,f.area,Date.now(),'schema')!;
  assert.match(scope(),/rerun the disputed/);
  assert.doesNotMatch(scope(),/Proceed|401/);
  await act({action:'combined',revision:3,key,draft:{...draft,observed:'200',result:'passed'}});
  assert.doesNotMatch(scope(),/Proceed|rerun the disputed/);
});

test('merge order separates blocked rehearsals from direct conflicts and checks a stack without changing refs',async t=>{
  const f=fixture(t);
  f.git('switch','-qc','extension','schema');
  f.file('readme.txt','additional work');
  f.commit('extend schema');
  f.git('switch','-q','main');
  const before=f.git('show-ref');
  const plan=await observeLanding(f.project,[],{...emptyPolicy,order:['extension','schema','consumer','metrics']});
  assert.deepEqual(plan.ordering?.proposal?.order,['schema','extension','consumer','metrics']);
  assert.equal(plan.ordering?.proposal?.clean,false);
  assert.equal(plan.ordering?.unchecked,0);
  assert.equal(plan.rows[2].rehearsal.conflictCount,1);
  assert.deepEqual(plan.ordering?.conflicts,[
    {first:'extension',second:'consumer',files:1},
    {first:'schema',second:'consumer',files:1},
  ]);
  const clean=await observeLanding(f.project,[],{...emptyPolicy,order:['extension','schema']});
  assert.equal(clean.ordering?.proposal?.clean,true);
  assert.match(clean.next,/schema/);
  const unavailable=await observeLanding(f.project,[],{...emptyPolicy,order:['missing','schema']});
  assert.equal(unavailable.ordering?.unchecked,1);
  assert.equal(unavailable.ordering?.proposal,undefined);
  assert.equal(f.git('show-ref'),before);
  assert.equal(f.git('status','--porcelain'),'');
});

test('a manual MR pipeline blocks progress and a train proposal is tied to the target and both revisions',async t=>{
  const f=fixture(t);
  f.project.remotes=[{name:'origin',url:'https://gitlab.com/test/service.git'}];
  const base=f.git('rev-parse','main');
  const gates=['schema','metrics'].map((branch,i)=>({request:40+i,branch,state:'opened' as const,
    source:'manual',mergeStatus:'mergeable',head:f.git('rev-parse',branch)}));
  const policy={...emptyPolicy,order:['schema','metrics'],forge:'https://gitlab.com/test/service'};
  const inspect=(targetHead=base,queue=[41,40])=>observeLanding(f.project,[],policy,undefined,async()=>({projectId:1,targetHead,gates,queue}));
  const plan=await inspect();
  assert.deepEqual(plan.ordering?.proposal?.order,['metrics','schema']);
  assert.equal((await inspect('d'.repeat(40))).ordering?.proposal,undefined);
  assert.equal((await inspect(base,[39])).ordering?.proposal,undefined);
  const one=await observeLanding(f.project,[],{...policy,order:['schema']},undefined,async()=>({projectId:1,targetHead:base,gates,queue:[]}));
  assert.match(one.next,/manual pipeline step/);
  gates[1].head='d'.repeat(40);
  assert.equal((await inspect()).ordering?.proposal,undefined);
});

test('a message can preview only a permutation of the same fresh order and cannot move completed steps',async t=>{
  const f=fixture(t);
  const view={observed:await observeLanding(f.project,[],f.policy), policy:{...f.policy,base:'main'},revision:3};
  f.project.branches=[...await localHeads(f.project)].map(([name,head])=>({name,head,exists:true})) as Project['branches'];
  const ref={key:view.observed.key,revision:3,count:3};
  const answer='Put metrics first.\nSuggested steps 3 → 1 → 2';
  const preview=()=>requestedOrder(answer,ref,f.project,view,Date.now());
  assert.deepEqual(preview(),['metrics','schema','consumer']);
  assert.deepEqual(view.policy.order,['schema','consumer','metrics']);
  for(const value of ['1 → 1 → 2','0 → 1 → 2','2 → 1','4 → 2 → 1','2 → 3 → 1 → 4','1 → 2 → 3','2 → 1 → 3 extra'])
    assert.equal(suggestedSteps('Suggested steps '+value,3),undefined);
  assert.equal(suggestedSteps(answer+'\nSuggested steps 2 → 1 → 3',3),undefined);
  ref.revision++;assert.equal(preview(),undefined);ref.revision--;
  f.project.baseBranch='production';assert.equal(preview(),undefined);f.project.baseBranch='main';
  view.observed.rows[0].landed=true;assert.equal(preview(),undefined);
  view.observed.rows[0].landed=false;view.observed.at-=610000;assert.equal(preview(),undefined);
});
