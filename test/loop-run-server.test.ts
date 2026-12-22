// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import path from 'node:path';
import os from 'node:os';
import type { RunView } from '../src/core/loops/run-types';
import type { Snapshot, Turn } from '../src/core/types';

test('the desktop can review with a simulated Codex and request one turn on the exact simulated Claude session',async t=>{
  const dir=realpathSync(mkdtempSync(path.join(os.tmpdir(),'loop-dispatch-')));
  process.env.NETHOS_DATA=dir;
  process.env.NETHOS_NO_SECRETS='1';
  process.env.NETHOS_CLAUDE_HOME=path.join(dir,'empty');
  const { Engine } = await import('../src/core/engine');
  const { Follower } = await import('../src/core/follow');
  const { PROVIDERS }=await import('../src/core/agent');
  const { saveSettings, DEFAULT_SETTINGS }=await import('../src/core/settings');
  const { claudeSource }=await import('../src/core/sources/claude');
  const { startServer }=await import('../src/server');
  const now=Date.now();
  const question='Which fixture should I use?', answer='Use the legacy fixture.';
  const claude=path.join(dir,'test-cli');
  const log=path.join(dir,'test.log');
  writeFileSync(claude,'#!'+process.execPath+'\n'+
    'const fs=require("fs");fs.appendFileSync("test.log",JSON.stringify([process.argv.slice(2),fs.readFileSync(0,"utf8")])+"\\n");',
    {mode:0o700});
  const git=(...args:string[])=>execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.org',
    '-c','core.hooksPath=/dev/null',...args],{cwd:dir,encoding:'utf8'}).trim();
  git('init','-q','--template=','-b','legacy');
  git('commit','--allow-empty','-qm','example');
  const head=git('rev-parse','HEAD');
  const nativeId='02378245-2941-4ff9-9b3f-742fc27bf991', id='claude:'+nativeId;
  const s={id,nativeId,kind:'main',tool:'claude',title:'Fixture',projectId:'p',cwd:dir,worktreePath:dir,updatedAt:now,
    branch:'legacy',reportedBranch:'legacy',live:false,status:{status:'needs-you',reason:'question',strength:'single',
      sources:[{kind:'session-file',at:now}],seenAt:now,since:now}};
  const project={id:'p',name:'Example',slug:'example',root:dir,sessionIds:[id],baseBranch:'main',remotes:[],signals:[],
    branches:[{head,name:'legacy',state:'active',exists:true,dirty:0,worktrees:[dir],sessionIds:[id]}],
    worktrees:[{head,path:dir,branch:'legacy',exists:true,detached:false}]};
  const snap={projects:[project],sessions:[s],sources:[{tool:'claude',ok:true}],generatedAt:now} as unknown as Snapshot;
  t.mock.method(Engine.prototype,'start',()=>{});
  t.mock.method(Engine.prototype,'rescan',async()=>snap);
  t.mock.method(Engine.prototype,'work',async()=>undefined);
  t.mock.method(Follower.prototype,'start',()=>{});
  let turn: Turn={open:false,reply:question,endedAt:now,lastAsk:'Cover old clients.',lastAskAt:now-1000};
  const source=claudeSource as typeof claudeSource & Required<Pick<typeof claudeSource,'turn'|'messages'>>;
  t.mock.method(source,'turn',async()=>turn);
  t.mock.method(source,'messages',async()=>[]);
  let reviews=0;
  const provider=PROVIDERS.find(p=>p.id==='codex-cli')!;
  t.mock.method(provider,'ask',async (input: {context:string}, emit:(e:unknown)=>void)=>{
    const packet=JSON.parse(input.context);
    assert.equal(packet.question,question);
    assert.equal(packet.goal,'Keep older clients working.');
    if (reviews===0) assert.equal(packet.rules,undefined);
    else {
      assert.equal(packet.approvedAnswer,undefined);
      assert.equal(packet.rules[0].answer,answer);
      assert.deepEqual(packet.alwaysAsk,['Changes to log retention periods']);
    }
    reviews++;
    emit({type:'text',text:JSON.stringify({question,verdict:'routine',reason:'Existing client coverage.',
      suggestion:'A draft only.',suggestedRule:{question:'Which test fixture should I choose?',answer},
      blockedBy:null,aligned:true,basis:'rule',matches:[0],confidence:93})});
  });
  saveSettings({...DEFAULT_SETTINGS,sources:{claude:false,codex:false,cursor:false},refreshSeconds:0,
    agent:{...DEFAULT_SETTINGS.agent,claudePath:claude},coord:{...DEFAULT_SETTINGS.coord,send:true,autoDraft:false}});
  const server=await startServer({port:0,uiDir:dir});
  t.after(async()=>{await server.close();rmSync(dir,{recursive:true,force:true});});
  const recordToken=JSON.parse(readFileSync(path.join(dir,'run.json'),'utf8')).recordToken;
  const request=(body?:unknown,token=server.token,query='')=>fetch('http://127.0.0.1:'+server.port+'/api/loop-runs'+query,{
    headers:{'x-nethos-token':token,'content-type':'application/json'},method:body?'POST':'GET',body:JSON.stringify(body)});
  const view=async():Promise<RunView>=>(await request()).json();
  const until=async(ready:(v:RunView)=>boolean)=>{
    for(let i=0;i<100;i++){const v=await view();if(ready(v)) return v;await wait(25);}
    assert.fail(JSON.stringify((await view()).runs[0]?.events));
  };
  assert.equal((await request(undefined,recordToken)).status,401);
  const threadQuery='?project=p&thread='+encodeURIComponent(id);
  assert.equal((await request(undefined,recordToken,threadQuery)).status,401);
  assert.deepEqual(await (await request(undefined,server.token,threadQuery)).json(),{state:'off'});
  server.engine.snapshot=snap;
  server.engine.emit('updated',snap);
  const [m]=(await until(v=>v.candidates.length===1)).candidates;
  const base={ids:[id],scope:'selected',share:false,minutes:15,reviewer:'codex',goal:'Keep older clients working.'};
  assert.equal((await request({action:'start',identities:[m.identity],draft:{...base,mode:'assist',rules:[]}})).status,200);
  const [collect]=(await until(v=>!!v.runs[0]?.events[0].suggestion)).runs;
  const event=collect.events[0];
  assert.equal(collect.sends,0);
  assert.equal(event.answer,'A draft only.');
  assert.equal((await request({action:'save-rule',id:collect.id,event:event.id,...event.suggestion})).status,200);
  assert.equal((await request({action:'pause',id:collect.id})).status,200);
  const [rule]=(await view()).savedRules!;
  const start={action:'start',identities:[m.identity],draft:{...base,mode:'auto',match:'meaning',confidence:90,
    alwaysAsk:['Changes to log retention periods'],
    rules:[{question:rule.question,answer:rule.answer,sourceProject:rule.project}]}};
  assert.equal((await request(start,recordToken)).status,401);
  assert.equal((await request(start)).status,200);
  await until(v=>v.runs[0]?.events.some(e=>e.kind==='send'));
  assert.equal((await request(start)).status,400);
  assert.deepEqual(JSON.parse(readFileSync(log,'utf8')),[['-p','--resume',nativeId],answer]);
  turn={open:true,lastAsk:answer,lastAskAt:Date.now()};
  s.updatedAt++;
  Object.assign(s.status,{status:'working',reason:'Active'});
  server.engine.emit('updated',snap);
  const [run]=(await until(v=>v.runs[0]?.events.some(e=>e.kind==='confirmed'))).runs;
  assert.deepEqual(await (await request(undefined,server.token,threadQuery)).json(),{
    state:'auto',run:run.id,until:run.until,branch:'legacy',
  });
  assert.deepEqual((await (await request(undefined,server.token,'?project=p')).json())[0],{
    id:run.id,started:run.started,until:run.until,state:'running',goal:start.draft.goal,mode:'auto',projects:['p'],count:1,
  });
  assert.deepEqual(run.draft.alwaysAsk,start.draft.alwaysAsk);
  assert.equal(reviews,2);
  assert.equal((await request({action:'pause',id:run.id})).status,200);
  assert.deepEqual(await (await request(undefined,server.token,threadQuery)).json(),{state:'paused',run:run.id});
});
