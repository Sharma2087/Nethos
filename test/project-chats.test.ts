// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Markdown } from '../ui/src/markdown';
import { diagramSupported } from '../ui/src/diagram';
import { projectSessions } from '../ui/src/projectSessions';
import type { Session, ThreadView } from '../ui/src/api';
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
  const watch = [{ id: desktop.id, phase: 'asked', feature: { title: 'Payments' } }] as ThreadView[];
  assert.deepEqual(projectSessions(all, watch, '').map(r => [r.session.id, r.group]), [[desktop.id,'Needs you'],[terminal.id,'Recent']]);
  assert.deepEqual(projectSessions(all, watch, 'payments DESKTOP').map(r => r.session), [desktop]);
  assert.deepEqual(projectSessions(all, watch, 'cli cache').map(r => r.session), [terminal]);
  assert.deepEqual(projectSessions(all, watch, 'subagent').map(r => r.session), [side]);
  assert.deepEqual(projectSessions(all, watch, hidden.id), []);
});

test('opening a tool is distinct from an observed working turn or approval', () => {
  const rows = projectSessions([session('a', { live: true }), session('b', { busy: true }),
    session('c', { live: true, waiting: 'approve' }), session('d', { waiting: 'old approval' })], [], '');
  assert.deepEqual(rows.map(r => r.group), ['Recent','Working','Needs you','Recent']);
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
  assert.deepEqual(projectSessions([a,b],[],'').map(r => r.disambiguation), ['left/app','right/app']);
  assert.deepEqual(projectSessions([a,{ ...b,cwd:a.cwd }],[],'').map(r => r.disambiguation), [a.id.slice(-8),b.id.slice(-8)]);
  assert.equal(projectSessions([a],[],'')[0].disambiguation,undefined);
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
