// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FollowItem, FollowSource, FollowView } from '../src/core/follow/types';
import { afterSourceRead, lastSuccessfulRead, requestSourceRefresh, sourceFreshness } from '../src/core/follow/status';
import { projectTerms, relevance } from '../src/core/follow/relevance';

const DATA = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-inbox-setup-')));
process.env.NETHOS_DATA = DATA;
process.env.NETHOS_NO_SECRETS = '1';

test('source freshness keeps the last successful read when later reads fail or saved settings change', () => {
  const first = afterSourceRead(undefined, { checkedAt: 1000, found: 4 });
  assert.equal(first.lastSuccessAt, 1000);
  const failed = afterSourceRead(first, { checkedAt: 2000, error: 'Fixture connection expired' });
  assert.deepEqual([failed.checkedAt, failed.lastSuccessAt, failed.found, failed.error], [2000, 1000, 4, 'Fixture connection expired']);
  const changed = requestSourceRefresh(failed);
  assert.deepEqual([changed.checkedAt, changed.lastSuccessAt, changed.refreshNeeded], [undefined, 1000, true]);
  const recovered = afterSourceRead(changed, { checkedAt: 3000, found: 0 });
  assert.deepEqual([recovered.lastSuccessAt, recovered.found, recovered.error, recovered.refreshNeeded], [3000, 0, undefined, undefined]);
  assert.equal(lastSuccessfulRead({ checkedAt: 900 }), 900, 'legacy successful status migrates without losing its timestamp');
  assert.equal(lastSuccessfulRead({ checkedAt: 900, error: 'failed' }), undefined, 'a legacy failure cannot be presented as a successful read');
  assert.equal(sourceFreshness({ enabled: true, everyMin: 5, status: first }, 400000).state, 'stale');
  assert.equal(sourceFreshness({ enabled: true, everyMin: 5, status: failed }, 2000).state, 'error');
  assert.equal(sourceFreshness({ enabled: false, everyMin: 5, status: first }, 2000).state, 'paused');
});

test('project rules recognize numbered Jira feature keys and expose deterministic boundaries', () => {
  const terms = projectTerms({ name: 'Harbor' }, [{ key: 'AE-42', title: 'Customer migration' }, { key: 'AE-71' }, { key: 'UI-8' }], ['Acme Ltd']);
  assert.deepEqual(terms.keys, ['AE', 'UI']);
  const item = (title: string) => ({ title, where: 'Gmail', from: 'A teammate' });
  assert.equal(relevance(item('ae-123 needs your answer'), terms), 'ae-123');
  assert.equal(relevance(item('UI-123abc is an unrelated identifier'), terms), undefined);
  assert.equal(relevance(item('No match for harborside themes'), terms), undefined);
  assert.equal(relevance(item('Question from ACME LTD'), terms), 'Acme Ltd');
  assert.equal(relevance(item('Customer migration cutover'), terms), 'Customer migration');
});

test('shared email is configured once, routed per project, persists across restart and recovers without losing cached results', async () => {
  const { Follower, EVERYWHERE } = await import('../src/core/follow');
  const projects = [
    { id: 'a', slug: 'harbor-inbox', name: 'Harbor', root: path.join(DATA, 'a') },
    { id: 'b', slug: 'zephyr-inbox', name: 'Zephyr', root: path.join(DATA, 'b') },
  ];
  const engine = { current: async () => ({ projects }), snapshot: { projects }, work: async (id: string) => ({ features: [{ key: id === 'a' ? 'AE-42' : 'ZEPH-9', title: id === 'a' ? 'Customer migration' : 'Realtime billing' }] }) };
  let reads = 0; let failing = false; let recovered = false;
  const metadata = async (): Promise<Pick<FollowView, 'slack' | 'claude' | 'trusted'>> => ({ slack: { saved: false }, claude: { available: false, detail: 'No real CLI used in this test.' }, trusted: false });
  const runtime = { metadata, read: async (_project: unknown, source: FollowSource): Promise<FollowItem[]> => {
    reads++;
    if (failing) throw new Error('Fixture connection needs sign-in');
    return (recovered ? ['AE-12 follow-up'] : ['AE-12 rollout review', 'ZEPH-9 launch review', 'Acme renewal', 'Personal access notice']).map((title, i) => ({ id: `${source.id}:message-${i}`, sourceId: source.id, where: 'Gmail', title, snippet: 'A cached fixture snippet.', at: Date.now() - (i === 2 ? 60 * 86400000 : i), kind: 'ask' }));
  } };
  let follower = new Follower(engine as never, runtime);
  const shared = await follower.saveSource(EVERYWHERE, { kind: 'claude', purpose: 'email', label: 'Shared email fixture', watch: 'Read unanswered fixture email', tools: ['mcp__claude_ai_Gmail__search_threads'], everyMin: 30 });
  const source = shared.sources[0];
  assert.equal(reads, 0, 'saving a source or reading its view does not contact mail');
  const check = () => (follower as unknown as { check: (project: object, id: string) => Promise<void> }).check({ id: EVERYWHERE, slug: '_everywhere', name: 'Fixture shared', root: DATA }, source.id);
  await check();
  let a = await follower.view('a'); let b = await follower.view('b');
  assert.deepEqual(a.related.map((item) => item.title), ['AE-12 rollout review']);
  assert.deepEqual(b.related.map((item) => item.title), ['ZEPH-9 launch review']);
  assert.equal(reads, 1, 'both projects reuse one shared read');
  assert.ok(a.matchRules?.some((rule) => rule.kind === 'ticket' && rule.value === 'AE'));
  assert.equal(a.sharedSources?.[0].status.found, 4);
  const succeededAt = a.sharedSources![0].status.lastSuccessAt!;
  a = await follower.saveKeywords('a', ['Acme']);
  assert.deepEqual(a.related.map((item) => item.title).sort(), ['AE-12 rollout review', 'Acme renewal']);
  assert.equal((await follower.view('b')).related.length, 1, 'project keywords never broaden another project');

  follower = new Follower(engine as never, runtime);
  a = await follower.view('a');
  assert.deepEqual(a.keywords, ['Acme']); assert.equal(a.sharedSources?.length, 1);
  assert.equal(a.sharedSources?.[0].purpose, 'email', 'explicit email setup survives restart without relying on a vendor name');
  assert.equal(reads, 1, 'restart preserves shared setup and cached messages without a duplicate read');
  const renewal = a.related.find(i => i.title==='Acme renewal')!;
  b = await follower.saveKeywords('b',['Acme']);
  assert.ok(b.related.some(i=>i.id===renewal.id));
  a = await follower.markDone('a',[renewal.id],true);
  assert.ok(!a.related.some(i=>i.id===renewal.id));
  assert.ok((await follower.view('b')).related.some(i=>i.id===renewal.id));
  assert.ok((await follower.view(EVERYWHERE)).items.some(i=>i.id===renewal.id));
  assert.ok(!(await follower.view('a')).related.some(i => i.id === renewal.id), 'older shared work stays dismissed after the next read');
  await follower.markDone('a',[renewal.id],false);
  await follower.saveKeywords('b',[]);
  failing = true;
  await check();
  a = await follower.view('a');
  assert.equal(a.sharedSources?.[0].status.lastSuccessAt, succeededAt);
  assert.match(a.sharedSources![0].status.error!, /Fixture connection/);
  assert.equal(a.related.length, 2, 'failed refresh preserves matched cached messages');
  await follower.saveSource(EVERYWHERE, { ...source, watch: 'Changed fixture query' });
  a = await follower.view('a');
  assert.equal(a.sharedSources![0].status.refreshNeeded, true);
  assert.equal(a.sharedSources![0].status.lastSuccessAt, succeededAt);
  assert.equal(a.related.length, 2);
  failing = false; recovered = true;
  await check();
  a = await follower.view('a'); b = await follower.view('b');
  assert.equal(a.sharedSources![0].status.error, undefined);
  assert.equal(a.sharedSources![0].status.refreshNeeded, undefined);
  assert.ok(a.sharedSources![0].status.lastSuccessAt! >= succeededAt);
  assert.deepEqual(a.related.map((item) => item.title), ['AE-12 follow-up']);
  assert.equal(b.related.length, 0, 'a successful current read replaces only that source’s old cached results');
  await assert.rejects(follower.checkNow('a', source.id), /no longer followed/, 'a shared source cannot be refreshed as a project-local source');
  assert.equal(reads, 3, 'all reads used the injected fixture, never a live mailbox or CLI');
});

test('preview, approval, pin, restart, mute and remove retain project boundaries',async()=>{
  const {Follower} = await import('../src/core/follow');
  const projects=['red','blue'].map(id=>({id,slug:id,name:id,root:DATA}));
  const engine={current:async()=>({projects}),work:async()=>({features:[]})};
  let reads=0;
  const runtime={metadata:async()=>({slack:{saved:false},claude:{available:false},trusted:false}),
    read:async (_p:unknown,s:FollowSource):Promise<FollowItem[]>=>{
      reads++;
      return [{id:s.id+':one',sourceId:s.id,where:'#release',title:'Ship Friday',kind:'new',at:Date.now()}];
    }};
  let follower=new Follower(engine as never,runtime);
  const draft:Partial<FollowSource>={kind:'codex',enabled:true,binding:{scope:{service:'slack',channel:'C1234567'},fingerprints:{}}};
  const preview=await follower.preview('red',draft);
  assert.equal((await follower.view('red')).sources.length,0);
  await assert.rejects(follower.apply('blue',preview.key));
  const v=await follower.apply('red',preview.key);
  await assert.rejects(follower.apply('red',preview.key));
  assert.equal(v.sources[0].enabled,false);
  assert.equal(v.sources[0].manual,true);
  assert.equal(reads,1);
  await follower.pin('red',preview.sourceId,true);
  const id=v.items[0].id;
  await follower.markDone('red',[id],true,true);
  follower=new Follower(engine as never,runtime);
  const cached=await follower.view('red');
  assert.deepEqual(cached.pins,[preview.sourceId]);
  assert.equal(cached.items.length,0);
  assert.equal(cached.hidden![0].muted,true);
  assert.equal((await follower.markDone('red',[id],false)).items.length,1);
  assert.equal(reads,1);
  const pending=await follower.preview('red',{...draft,id:preview.sourceId});
  const removed=await follower.removeSource('red',preview.sourceId);
  assert.deepEqual(removed.pins,[]);
  assert.equal(removed.items.length,0);
  await assert.rejects(follower.apply('red',pending.key));
  await assert.rejects(follower.saveSource('red',draft));
});

test('tracked messages, default Slack connection and opt-in drafts follow a project across restarts',async()=>{
  const {Follower}=await import('../src/core/follow');
  const projects=['lime','indigo'].map(id=>({id,slug:id,name:id,root:DATA}));
  const engine={settings:{agent:{provider:'codex-cli',quickModel:'haiku'}},current:async()=>({projects}),work:async()=>({features:[]})};
  const runtime={metadata:async()=>({slack:{saved:false},claude:{available:false},trusted:false}),
    read:async (_p:unknown,s:FollowSource):Promise<FollowItem[]>=>[{id:s.id+':post',sourceId:s.id,where:'#release',title:'Friday',kind:'new',at:Date.now()}]};
  let f=new Follower(engine as never,runtime);
  const add=async(channel:string)=>{
    const pending=await f.preview('lime',{kind:'codex',binding:{scope:{service:'slack',channel},fingerprints:{}}});
    return f.apply('lime',pending.key);
  };
  const first=await add('C0011223');
  const second=await add('C0099887');
  assert.equal(second.defaultSlack,first.sources[0].id);
  assert.equal(first.suggestions?.auto,false);
  const item=first.items[0];
  const key=first.suggestions!.key;
  await f.preferences('lime','primary',second.sources[1].id,true);
  await f.preferences('lime','track',item.id,true,item.at);
  await f.preferences('lime','drafts',key,true);
  f=new Follower(engine as never,runtime);
  const after=await f.view('lime');
  assert.equal(after.defaultSlack,second.sources[1].id);
  assert.deepEqual(after.tracked,[item.id]);
  assert.equal(after.suggestions?.auto,true);
  assert.equal((await f.view('indigo')).suggestions?.auto,false);
  await assert.rejects(f.preferences('indigo','track',item.id,true,item.at));
  await assert.rejects(f.preferences('indigo','primary',first.sources[0].id,true));
  await assert.rejects(f.preferences('lime','track',item.id,true,item.at+1));
  engine.settings.agent.provider='claude-cli';
  assert.equal((await f.view('lime')).suggestions?.auto,false);
  await assert.rejects(f.preferences('lime','drafts',key,true));
  assert.deepEqual((await f.markDone('lime',[item.id],true)).tracked,[]);
  assert.equal((await f.removeSource('lime',second.sources[1].id)).defaultSlack,first.sources[0].id);
});

test('drafts and summaries send only selected evidence to a stub model and reject stale, unapproved and cross-project text',async()=>{
  const {ReadingRoom,suggestionProvider}=await import('../src/core/follow/reader');
  const room=new ReadingRoom();
  const agent={provider:'codex-cli'} as never;
  const config=suggestionProvider(agent)!;
  const item={sourceId:'s',id:'s:message',title:'Check in',at:1234,where:'Gmail',kind:'ask' as const};
  const view={items:[item,{...item,id:'other',title:'unrelated'}],related:[],sources:[{id:'s',purpose:'email',status:{}}],suggestions:{...config,auto:false}} as unknown as import('../src/core/follow/types').FollowView;
  const detail=room.remember('lime',item,{parts:[{text:'Message body'}]});
  const plain={action:'draft' as const,providerKey:config.key,items:[{id:item.id,at:item.at}]};
  const modelCalls:string[]=[];
  const stub=async(_a:unknown,_s:string,c:string)=>{modelCalls.push(c);return {output:'Review me',provider:'Fixture',model:undefined};};
  const generate=(changes:Partial<import('../src/core/follow/types').InboxRequest>,project='lime')=>room.suggest(project,view,agent,{...plain,...changes},'project brief',stub);
  await assert.rejects(generate({automatic:true}));
  await assert.rejects(generate({items:[{id:item.id,at:1235}]}));
  await assert.rejects(generate({evidence:detail.evidence},'other'));
  await assert.rejects(generate({action:'summary',evidence:detail.evidence}));
  assert.equal(modelCalls.length,0);
  view.suggestions!.auto=true;
  await assert.rejects(generate({automatic:true,includeBrief:true}));
  await assert.rejects(generate({automatic:true,evidence:detail.evidence}));
  await generate({automatic:true});
  await generate({action:'summary'});
  assert.doesNotMatch(modelCalls.join(' '),/Message body|project brief|unrelated/);
  await generate({includeBrief:true,evidence:detail.evidence});
  assert.match(modelCalls[2],/Message body/);
  assert.match(modelCalls[2],/project brief/);
  view.sources[0].status.error='read unavailable';
  await assert.rejects(generate({}),/Refresh/);
});
