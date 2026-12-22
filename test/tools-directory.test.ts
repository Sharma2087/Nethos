// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Project, Snapshot } from '../src/core/types';

test('the tool directory includes quiet project scopes without changing Home recap', async t => {
  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), 'tools-directory-')));
  process.env.NETHOS_DATA = path.join(scratch, 'profile');
  process.env.NETHOS_NO_SECRETS = '1';
  t.after(() => rmSync(scratch, {recursive:true,force:true}));
  const root = path.join(scratch, 'quiet');
  mkdirSync(root);
  const project: Project = {id:'quiet',name:'Quiet',slug:'quiet',root,commonDir:'',baseBranch:'',remotes:[],branches:[],worktrees:[],sessionIds:[],signals:[],lastActivityAt:0};
  const snapshot: Snapshot = {generatedAt:Date.now(),durationMs:0,windowDays:14,projects:[project],sessions:[],sources:[],folders:[],unassigned:[]};
  const {DEFAULT_SETTINGS,saveSettings} = await import('../src/core/settings');
  // An explicit missing fixture path fails closed, including on a Mac with a host app installed.
  saveSettings({...DEFAULT_SETTINGS,refreshSeconds:0,sources:{claude:false,codex:false,cursor:false},
    agent:{...DEFAULT_SETTINGS.agent,claudePath:path.join(scratch,'missing-claude'),codexPath:path.join(scratch,'missing-codex')}});
  const {Engine} = await import('../src/core/engine');
  const {Follower} = await import('../src/core/follow');
  const {Coordinator} = await import('../src/core/coord');
  const {startServer} = await import('../src/server');
  t.mock.method(Engine.prototype,'start',()=>{});
  t.mock.method(Engine.prototype,'current',async()=>snapshot);
  t.mock.method(Follower.prototype,'start',()=>{});
  t.mock.method(Follower.prototype,'everywhere',async()=>[]);
  t.mock.method(Coordinator.prototype,'start',()=>{});
  t.mock.method(Coordinator.prototype,'waitingEverywhere',async()=>[]);
  t.mock.method(Coordinator.prototype,'eventsEverywhere',()=>[]);
  const server = await startServer({port:0,uiDir:scratch,token:'fixture'});
  try {
    assert.notEqual(server.port,4319);
    const get = (route:string) => fetch('http://127.0.0.1:'+server.port+route,{headers:{'x-nethos-token':server.token}});
    const recap = await get('/api/home');
    assert.equal(recap.status,200);
    assert.deepEqual((await recap.json()).projects,[]);
    const response = await get('/api/tools');
    assert.equal(response.status,200);
    const directory = await response.json();
    assert.deepEqual(directory.projects.map((p:{id:string;root:string})=>({id:p.id,root:p.root})),[{id:'quiet',root}]);
  } finally { await server.close(); }
});
