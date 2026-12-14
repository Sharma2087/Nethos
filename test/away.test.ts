// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createServer, type Socket} from 'node:net';
import {once} from 'node:events';
import {mkdirSync, rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import type {Session,Snapshot} from '../src/core/types';
import {AwayAccess, phoneSnapshot, NOTICE, type AwayRequest} from '../src/server/away';
import {allowed} from '../src/server/auth';

const now = Date.now();
function example(): Snapshot {
  const thread:Session = {nativeId:'PRIVATE',updatedAt:now,kind:'main',id:'claude:PRIVATE', projectId:'/PRIVATE', tool:'claude', title:'PRIVATE',
    cwd:'PRIVATE',firstPrompt:'PRIVATE',note:'PRIVATE',branch:'feat/report',meta:{foo:'PRIVATE'},
    status:{status:'needs-you',reason:'PRIVATE',since:now-3000,seenAt:now,strength:'confirmed', sources:[]}};
  return {
    generatedAt:now,projects:[{id:'/PRIVATE',name:'Harbor',root:'/PRIVATE'},{id:'other',name:'Other'}],
    sessions:[thread,{...thread,id:'other',projectId:'other',branch:'PRIVATE',tool:'cursor'},
      {...thread,id:'closed',closed:true},{...thread,id:'child',kind:'subagent'}],
    sources:[{tool:'claude',ok:true},{tool:'cursor',ok:false}],
  } as Snapshot;
}
const scope = ['/PRIVATE'];
const input = {action:'connect',notice:NOTICE,projects:scope,code:'0123456789abcdef',alerts:false,labels:false,minutes:15} as const;

test('status projection has no transcript, title, id, path, unrelated provider or raw reason',()=>{
  const key = randomBytes(32);
  const s = example();
  const plain = phoneSnapshot(s,scope,false,key,now);
  assert.doesNotMatch(JSON.stringify(plain),/PRIVATE|feat|Harbor|cursor|Other/);
  assert.equal(plain.rows.length,1);
  assert.equal(plain.projects[0].waiting,1);
  const named = phoneSnapshot(s,scope,true,key,now);
  assert.equal(named.rows[0].branch,'feat/report');
  assert.equal(named.projects[0].name,'Harbor');
  assert.doesNotMatch(JSON.stringify(named),/PRIVATE/);
  assert.equal(named.rows[0].episode,plain.rows[0].episode);
  assert.notEqual(phoneSnapshot(s,scope,true,randomBytes(32),now).rows[0].episode,plain.rows[0].episode);
  assert.equal(phoneSnapshot(s,scope,false,key,now+3600000).rows.length,0);
  s.sources[0].degraded=['turn'];
  const degraded = phoneSnapshot(s,scope,true,key,now);
  assert.equal(degraded.projects[0].unknown,1);
  assert.deepEqual(degraded.unavailable,['claude']);
});

test('no implicit grant, no authority for agent record clients, strict project and consent selection',()=>{
  assert.equal(allowed('/api/away','record','window','record'),false);
  const away = new AwayAccess(example);
  for (const patch of [{notice:''},{projects:[]},{projects:['missing']},{projects:[...scope,...scope]},
    {minutes:5},{alerts:'true'},{labels:1}])
    assert.throws(()=>away.change({...input,...patch} as AwayRequest),/Accept the notice/);
  assert.throws(()=>away.change({action:'approve',id:'obsolete'}));
  assert.deepEqual(away.status(),{phase:'off'});
});

test('private socket emits no data until approval, sends only scoped status and ends on scope change',async t=>{
  const s=example();
  const away=new AwayAccess(()=>s);
  const code=randomBytes(8).toString('hex');
  const folder=join(tmpdir(),'nr-'+code);
  mkdirSync(folder,{mode:0o700});
  let peer:Socket|undefined;
  let buffer='';
  const server=createServer(socket=>{
    peer=socket;
    socket.on('data',chunk=>buffer+=chunk);
    socket.write(JSON.stringify({type:'pair',version:1,pin:'00112233',origin:'https://studio.example.ts.net:8443'})+'\n');
  });
  t.after(()=>{away.stop();peer?.destroy();server.close(()=>rmdirSync(folder));});
  server.listen(join(folder,'monitor.sock'));
  await once(server,'listening');
  const {id}=away.change({...input,code});
  const until=async (condition:()=>boolean) => {
    const deadline=Date.now()+7_000;
    while(!condition() && Date.now()<deadline) await wait(20);
    assert.ok(condition());
  };
  await until(()=>away.status().phase==='pairing');
  assert.throws(()=>away.change({action:'approve',id:id!}));
  peer!.write('{"type":"confirm","match":"123456"}\n');
  await until(()=>away.status().phase==='confirm');
  assert.equal(buffer,'');
  assert.throws(()=>away.change({action:'approve',id:'old'}));
  away.change({action:'approve',id:id!});
  await until(()=>buffer.includes('snapshot'));
  assert.doesNotMatch(buffer,/PRIVATE|Harbor|report/);
  s.projects[0].root='changed';
  await until(()=>away.status().phase==='off');
  assert.equal(away.status().projects,undefined);
});

test('optional launcher requires consent, forwards no projects before approval, and closes on stop',()=>{
  const sample=example();
  const sent:object[]=[];
  let launch=0,closed=0;
  let deliver!:(message:unknown)=>void;
  const away=new AwayAccess(()=>sample,()=>false,{
    installed:()=>true,
    open(receive){
      launch++;
      deliver=receive;
      return {send(value){sent.push(value);return true;},close(){closed++;}};
    }
  });
  const request={...input,code:'',managed:true};
  assert.equal(away.status().launcher,true);
  assert.throws(()=>away.change({...request,notice:'no'} as unknown as AwayRequest));
  assert.throws(()=>away.change({...request,projects:[]}));
  assert.throws(()=>new AwayAccess(()=>sample).change(request));
  assert.equal(launch,0);
  const {id}=away.change(request);
  assert.equal(launch,1);
  const pair={type:'pair',version:1,origin:'https://studio.example.ts.net:8443',pin:'12345678',until:Date.now()+150_000,qr:'0'.repeat(441)};
  deliver(pair);
  assert.equal(away.status().qr,pair.qr);
  assert.equal(away.status().until,pair.until);
  deliver({type:'confirm',match:'456789'});
  assert.equal(away.status().qr,undefined);
  assert.equal(away.status().pin,undefined);
  assert.deepEqual(sent,[]);
  away.change({action:'approve',id:id!});
  assert.equal(sent.length,1);
  assert.doesNotMatch(JSON.stringify(sent),/PRIVATE/);
  away.change({action:'stop',id:id!});
  assert.equal(closed,1);
  const stale=deliver;
  away.change(request);
  stale(pair);
  assert.equal(away.status().phase,'connecting');
  deliver({...pair,qr:'invalid'});
  assert.equal(away.status().phase,'off');
  assert.equal(closed,2);
});

test('missing or mismatched optional file is never launched',async t=>{
  const {phoneLauncher}=await import('../src/desktop/phone-launcher');
  const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs');
  const dir=mkdtempSync(join(tmpdir(),'nethos-addon-test-'));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  const file=join(dir,'Nethos Remote.cjs');
  assert.equal(phoneLauncher('',file),undefined);
  const launcher=phoneLauncher('a'.repeat(64),file)!;
  assert.equal(launcher.installed(),false);
  writeFileSync(file,'placeholder');
  assert.throws(()=>launcher.open(()=>{},()=>{}),/does not match/);
});
