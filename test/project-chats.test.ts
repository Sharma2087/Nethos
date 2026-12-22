// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Markdown } from '../ui/src/markdown';
import { diagramSupported } from '../ui/src/diagram';
import { projectSessions, projectSessionTree, threadChildren, threadPreview } from '../ui/src/projectSessions';
import type { Session, CoordView } from '../ui/src/api';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { claudeSource } from '../src/core/sources/claude';
import { codexSource } from '../src/core/sources/codex';
import { cursorSource } from '../src/core/sources/cursor';

const markup = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));
const session = (id: string, extra: Partial<Session> = {}): Session => ({
  id, nativeId: id, tool: 'codex', kind: 'main', title: 'Review cache', cwd: '/fixture', updatedAt: 100,
  activity: 'recent', ...extra,
});

test('chat search keeps duplicate titles distinct and finds terminal, desktop and related chats', () => {
  const terminal = session('codex:1', { meta: { originator: 'codex_cli_rs' } });
  const desktop = session('claude:2', { tool: 'claude', meta: { entrypoint: 'desktop' } });
  const side = session('codex:3', { kind: 'subagent', parentId: terminal.id });
  const hidden = session('codex:4', { closed: true });
  const all = [terminal, desktop, side, hidden];
  const watch = {
    generatedAt: Date.now(),
    items: [{ id: 'ask', threadId: desktop.id, tool: desktop.tool, status: 'open', kind: 'asked', question: 'Keep this cache?' }],
    threads: [{ id: desktop.id, updatedAt: desktop.updatedAt, tool: desktop.tool, phase: 'asked', feature: { title: 'Payments' },
      item: 'ask', question: { text: 'Keep this cache?', options: [] }, waitsOn: [] }],
  } as unknown as CoordView;
  assert.deepEqual(projectSessions(all, watch, '').map(r => [r.session.id, r.group]), [[desktop.id,'Needs you'],[terminal.id,'Recent']]);
  assert.deepEqual(projectSessions(all, watch, 'payments DESKTOP').map(r => r.session), [desktop]);
  assert.deepEqual(projectSessions(all, watch, 'cli cache').map(r => r.session), [terminal]);
  assert.deepEqual(projectSessions(all, watch, 'subagent').map(r => r.session), [side]);
  assert.deepEqual(projectSessions(all, watch, hidden.id), []);
});

test('opening a tool is distinct from an observed working turn or approval', () => {
  const rows = projectSessions([session('a', { live: true }), session('b', { busy: true }),
    session('c', { live: true, waiting: 'approve' }), session('d', { waiting: 'old approval' })], undefined, '');
  assert.deepEqual(rows.map(r => r.group), ['Recent','Working','Needs you','Recent']);
});

test('reader delivery moves a nested recipient out of Needs you without losing its open path', () => {
  const owner = session('owner', {tool:'claude'});
  const child = session('lane', {tool:'claude', parentId:owner.id, meta:{desktopSpawn:true}});
  const peer = session('peer', {tool:'claude'});
  const coord = {
    generatedAt:190,
    items:[child,peer].map(s => ({ id:'ask-' + s.id, threadId:s.id, kind:'asked', status:'open', tool:s.tool, at:100, question:'Keep the fixture?' })),
    threads:[child,peer].map(s => ({ ...s, phase:'asked', item:'ask-' + s.id, lastAskAt:60, question:{text:'Keep the fixture?'}, pinnedForReview:s === child })),
  } as unknown as CoordView;
  const reply = {id:child.id, item:'ask-lane', previousAskAt:60, at:150, kind:'paused', label:'Submitted'};
  const view = (kind:string, needsOnly:boolean, selected = child.id) =>
    projectSessionTree([owner,child,peer],coord,'',200,selected,3,needsOnly,{...reply,kind});
  for (const needsOnly of [true,false]) {
    for (const [kind,section] of [['paused','Paused'],['running','Working']]) {
      const {roots,waiting,next} = view(kind,needsOnly);
      const path = roots.find(r=>r.selectedPath)!;
      assert.equal(path.session.id,owner.id);
      assert.equal(path.section,section);
      assert.equal(path.pendingChildren,0);
      assert.equal(path.reviewPriority,undefined);
      assert.equal(threadChildren(path,false).shown[0].session.id,child.id);
      assert.deepEqual(waiting.map(r=>r.session.id),[peer.id]);
      assert.equal(next?.session.id,peer.id);
    }
  }
  assert.equal(view('running',true,peer.id).waiting.length,2);
  coord.threads[0].awaitingReceipt = true;
  coord.threads[0].claudeDelivery = {state:'submitted',at:160};
  const refreshed = view('running',false,peer.id);
  assert.deepEqual(refreshed.waiting.map(r=>r.session.id),[peer.id]);
  assert.equal(refreshed.roots.find(r=>r.session.id===owner.id)?.section,'Paused');
  assert.equal(view('running',true).roots.find(r=>r.selectedPath)?.section,'Paused');
  coord.items[1].status = 'answered';
  assert.equal(view('running',true).next,undefined);
  assert.deepEqual(projectSessionTree([owner,child,peer],coord,'',200,undefined,3,true).roots,[]);
});

test('reader delivery cannot obscure a different question or approval on the same thread', () => {
  const s = session('lane', {tool:'claude', live:true,
    status:{status:'needs-you', strength:'single', sources:[], since:100, seenAt:190, reason:'question'}});
  const item = { id:'new', threadId:s.id, tool:s.tool, kind:'asked', status:'open', at:100, question:'Keep the fixture?' };
  const turn = { ...s, phase:'asked', item:item.id, lastAskAt:60, question:{text:item.question} };
  const coord = {generatedAt:190, items:[item], threads:[turn]} as unknown as CoordView;
  const reply = {id:s.id, item:'old', previousAskAt:60, at:150, kind:'running', label:'Working'};
  const row = () => projectSessionTree([s],coord,'',200,s.id,3,true,reply).roots[0];
  assert.equal(row().group,'Needs you');
  assert.equal(row().live,undefined);
  turn.item = item.id = reply.item;
  turn.lastAskAt = 90;
  assert.equal(row().group,'Needs you');
  turn.lastAskAt = 60;
  turn.phase = item.kind = 'approval';
  assert.equal(row().group,'Needs you');
  turn.phase = 'asked';
  coord.threads[0].item = undefined;
  assert.equal(row().group,'Working');
  turn.lastAskAt = 120;
  assert.equal(row().group,'Needs you');
});

test('shared replies render tables, nested lists, checked tasks and readable code', () => {
  const html = markup('| Tool | Count |\n| :--- | ---: |\n| Codex | **2** |\n\n- [x] Done\n  - Detail\n\n```js\nconst x = 1;\n```');
  for (const tag of ['<table>', '<thead>', '<tbody>', '<strong>2</strong>', 'type="checkbox"', 'disabled', 'language-js']) assert.ok(html.includes(tag), tag);
});

test('reply previews only render complete supported fences and retain unsupported source', () => {
  for (const type of ['flowchart LR','sequenceDiagram','stateDiagram-v2','classDiagram','erDiagram','xychart-beta'])
    assert.equal(diagramSupported('mermaid', '%% comment\n' + type + '\n A'), true);
  assert.equal(diagramSupported('mermaid','graph TD\n' + 'a'.repeat(21000)), false);
  const block = '```mermaid\nflowchart LR\n A --> B';
  assert.doesNotMatch(markup(block), /<figure/);
  assert.match(markup(block+'\n```'), /<figure/);
  assert.match(markup('~~~mermaid\n%%{init: {}}%%\nchart\n~~~'), /preview unavailable/);
  assert.match(markup('```svg\n<svg xmlns="http:\/\/www.w3.org/2000/svg"><text>Build</text></svg>\n```'), /<figure/);
});

test('reply markup never automatically loads a remote image or executes inline HTML', () => {
  const html = markup('![remote](https://example.net/pixel) ![local](file:///private/token) [link](javascript:void) <script>bad()</script>');
  assert.doesNotMatch(html, /<img|<script|href="(?:javascript|file):/i);
  assert.match(html, /href="https:\/\/example.net\/pixel" target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /&lt;script&gt;/);
});

test('the three transcript adapters preserve table rows, fences and embedded role labels as one assistant message', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'nethos-rich-messages-'));
  const text = '| Item | Done |\n|---|---:|\n| Cache | 4 |\n\nUSER: quoted text\n\n```svg\n<svg></svg>\n```';
  try {
    for (const [source, entries] of [
      [claudeSource, [{ type:'assistant', message:{ content:[{type:'text',text}] } }]],
      [cursorSource, [{ role:'assistant', message:{ content:[{type:'text',text}] } }]],
      [codexSource, ['developer','assistant'].map(role => ({ type:'response_item', payload:{type:'message',role,content:[{type:'output_text',text}]} }))],
    ] as const) {
      const file = path.join(dir,source.id + '.jsonl');
      await writeFile(file, entries.map(entry => JSON.stringify(entry)).join('\n')+'\n');
      assert.deepEqual(await source.messages!(session(source.id, { transcriptPath:file })), [{ who:'thread', text }], source.id);
    }
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test('local image previews require an in-project raster file and a matching thread', async () => {
  const { readProjectImage } = await import('../src/server/project-image');
  const { mkdir, symlink } = await import('node:fs/promises');
  const root = await mkdtemp(path.join(os.tmpdir(), 'nethos-image-'));
  try {
    const folder = path.join(root, 'project');
    await mkdir(folder);
    const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhGUAAAAASUVORK5CYII=', 'base64');
    const project = { id: 'p', root: folder, sessionIds: ['id'], worktrees: [] } as unknown as import('../src/core/types').Project;
    const chat = session('id', { projectId:'p',cwd:folder });
    await writeFile(path.join(folder,'report.png'), image);
    await writeFile(path.join(root,'other.png'), image);
    await symlink(path.join(root,'other.png'), path.join(folder,'alias.png'));
    await writeFile(path.join(folder,'wrong.png'), 'plain text in an image file');
    const preview = await readProjectImage(project,chat,'report.png');
    assert.equal(preview?.type,'image/png');
    assert.deepEqual(preview.data,image);
    for (const name of ['wrong.png','../other.png','alias.png','missing.png','page.html']) assert.equal(await readProjectImage(project,chat,name),undefined);
    assert.equal(await readProjectImage(project,{ ...chat,projectId:'q' },'report.png'),undefined);
  } finally { await rm(root,{recursive:true,force:true}); }
});

test('project images are explicit previews and nested image links have one action', () => {
  const scoped = (text: string) => renderToStaticMarkup(createElement(Markdown, { text, scope: { project:'demo' } }));
  const html = scoped('![Throughput](./artifacts/chart.png)');
  assert.match(html,/View image/);
  assert.doesNotMatch(html,/<img |\/api\/project\/image/);
  const link = scoped('[![Badge](https://example.com/badge.png)](https://example.com/docs)');
  assert.equal(link.match(/<a /g)?.length,1);
  assert.doesNotMatch(link,/<img /);
});

test('identical chat rows show checkout or identity only when needed', () => {
  const a = session('codex:alpha',{cwd:'/demo/left/app'});
  const b = session('codex:bravo',{cwd:'/demo/right/app'});
  assert.deepEqual(projectSessions([a,b],undefined,'').map(r => r.disambiguation), ['left/app','right/app']);
  assert.deepEqual(projectSessions([a,{ ...b,cwd:a.cwd }],undefined,'').map(r => r.disambiguation), [a.id.slice(-8),b.id.slice(-8)]);
  assert.equal(projectSessions([a],undefined,'')[0].disambiguation,undefined);
});

test('Codex history skips setup, keeps event-only finals and deduplicates the same turn', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(),'nethos-event-messages-'));
  try {
    const f = path.join(dir,'turns.jsonl');
    const message = (role:string,text:string) => ({type:'response_item',payload:{type:'message',role,content:[{type:role==='user'?'input_text':'output_text',text}]}});
    const final = (text:string) => ({type:'event_msg',payload:{type:'task_complete',last_agent_message:text}});
    await writeFile(f, [message('user','<environment_context>setup</environment_context>'),message('user','Check it.'),final('First reply.'),message('user','And now?'),message('assistant','Second reply.'),final('Second reply.')].map(v => JSON.stringify(v)).join('\n'));
    assert.deepEqual((await codexSource.messages!(session('s',{transcriptPath:f}))).map(m=>m.text),['Check it.','First reply.','And now?','Second reply.']);
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test('same id uses the newest record and separate ids retain independent recipients', () => {
  const a = session('codex:1'), b = session('codex:2');
  const newer = {...a, updatedAt: 200, title: 'Newest title'};
  for (const input of [[a,b,newer],[newer,b,a]]) {
    assert.deepEqual(projectSessions(input,undefined,'').map(row=>row.session),[newer,b]);
    assert.equal(projectSessions(input,undefined,'Newest')[0].session.id,a.id);
  }
});

test('Threads keeps linked desktop lanes, earlier transcripts and read-only agents under the right parent', () => {
  const main = session('main', {tool:'claude',projectId:'demo'});
  const child = (id:string,parentId = main.id,extra:Partial<Session> = {}) =>
    ({...main,id,nativeId:id,parentId,meta:{desktopSpawn:true},...extra});
  const parent = child('parent');
  const a = child('a',parent.id,{branch:'seam/a',busy:true});
  const b = child('b',parent.id,{live:true,waiting:'answer',branch:'seam/b'});
  const c = child('c',parent.id,{branch:'seam/c'});
  const sub = child('sub',a.id,{kind:'subagent',meta:{}});
  const old = child('prior',undefined,{meta:{previousFor:parent.id}});
  const other = child('another',main.id,{meta:{forkOf:main.id}});
  const list = [a,b,c,sub,parent,main,b,old,other];
  const {roots,waiting,next} = projectSessionTree(list,undefined,'',Date.now(),a.id);
  assert.equal(roots.length,2);
  const root = roots.find(n => n.session.id === main.id)!;
  assert.deepEqual([root.section,root.group,root.selectedPath],['Needs you','Recent',true]);
  const lane = root.children[0];
  assert.equal(lane.session.id,parent.id);
  assert.deepEqual(lane.children.map(n=>n.session.id),['a','b','c']);
  assert.deepEqual(lane.history.map(n=>n.session.id),['prior']);
  assert.deepEqual(lane.children[0].children.map(n=>n.session.id),['sub']);
  assert.equal(waiting.length,1);
  assert.equal(next?.session.id,b.id);
  const search = projectSessionTree(list,undefined,'seam/c',Date.now());
  assert.equal(search.next?.session.id,c.id);
  assert.deepEqual(search.roots[0].children[0].children.map(n=>n.session.id),['c']);
  const broken = [child('x','y'),child('y','x'),child('orphan','missing'),main,child('wrong',main.id,{projectId:'elsewhere'})];
  assert.equal(projectSessionTree(broken,undefined,'',Date.now()).roots.length,broken.length);
});

test('the focused path shows the exact nested question, with sibling logs available on demand', () => {
  const now = 1_900_000_000_000;
  const parent = session('parent',{title:'Project',updatedAt:now-300});
  const nested = (id:string,parentId:string,extra:Partial<Session>={}) =>
    session(id,{title:id,parentId,updatedAt:now-150,meta:{desktopSpawn:true},...extra});
  const middle = nested('Middle','parent');
  const child = nested('Billing','Middle');
  const sibling = nested('Check history','Middle',{kind:'subagent',meta:{},updatedAt:now});
  const aside = nested('Aside','parent',{kind:'side',meta:{},updatedAt:now-42*86_400_000});
  const sessions = [parent,middle,child,sibling,aside];
  const question = 'Keep both handlers?';
  const watch = {
    generatedAt:now,
    items:[{id:'ask',threadId:child.id,tool:child.tool,status:'open',kind:'asked',question}],
    threads:[{id:child.id,tool:child.tool,updatedAt:child.updatedAt,phase:'asked',item:'ask',question:{text:question,options:[]},waitsOn:[]}],
  } as unknown as CoordView;
  const current = projectSessionTree(sessions,watch,'',now,undefined,3);
  assert.equal(current.next?.session.id,child.id);
  assert.equal(current.parent?.id,middle.id);
  assert.equal(threadPreview(current.next!).title,question);
  assert.equal(threadPreview(current.next!).source,child.title);
  const root=current.roots[0];
  assert.equal(root.pendingChildren,1);
  assert.equal(root.children.length,1);
  const path=threadChildren(root.children[0],false);
  assert.equal(path.expanded,true);
  assert.deepEqual(path.shown.map(c=>c.session.id),[child.id]);
  assert.equal(path.remaining,1);
  assert.equal(threadChildren(root.children[0],false,true).shown.length,2);
  const find=projectSessionTree(sessions,watch,'Aside',now,undefined,3);
  assert.equal(find.next?.session.id,aside.id);
  assert.equal(find.parent?.id,parent.id);
  assert.equal(threadPreview(find.next!).label,'Side chat');
});

test('a recent read-only log cannot displace the last conversation', () => {
  const main = session('owner');
  const background = session('bg',{kind:'subagent',parentId:main.id,updatedAt:104});
  const transcript = session('prior',{meta:{previousFor:main.id},updatedAt:105});
  const view=projectSessionTree([main,background,transcript],undefined,'',120,main.id,3);
  assert.equal(view.next?.session.id,main.id);
  assert.equal(threadChildren(view.roots[0],false).expanded,false);
  assert.equal(threadChildren(view.roots[0],false,true).shown.length,2);
});
