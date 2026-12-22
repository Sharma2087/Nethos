// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { callClaudeRead, discoverClaudeReads } from '../src/core/widget-sources/claude-tools';

const shipments={name:'list_shipments',annotations:{readOnly:true},description:'Shipment history.\nArgs:\n  warehouse (string, required): Depot code'};
const plugin={name:'plugin:atlas:freight',scope:'project',status:'connected',source:'plugin',tools:[shipments],
  config:{type:'http',url:'https://private.invalid/scope',headers:{Authorization:'PRIVATE'}}};

function fixture(t:TestContext) {
  const dir=realpathSync(mkdtempSync(path.join(tmpdir(),'widget-claude-')));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const bin=path.join(dir,'mock-host');
  const calls=path.join(dir,'calls');
  writeFileSync(calls,'');
  writeFileSync(bin,[
    '#!/usr/bin/env node',
    'const fs=require("node:fs"), argv=process.argv.slice(2), s=JSON.parse(fs.readFileSync("scenario","utf8"));',
    'const emit=x=>console.log(JSON.stringify(x)), record=x=>fs.appendFileSync("calls",x+"\\n");',
    'if(argv[argv.indexOf("--tools")+1]!=="" || argv[argv.indexOf("--permission-mode")+1]!=="dontAsk")process.exit(1);',
    'require("node:readline").createInterface({input:process.stdin}).on("line",line=>{',
    '  const frame=JSON.parse(line);',
    '  if(frame.type==="control_request"){',
    '    record(frame.request.subtype);',
    '    if(s.mode==="approval")return emit({type:"control_request",request:{subtype:"can_use_tool",input:"PRIVATE"}});',
    '    const response=frame.request.subtype==="initialize"?{}:{mcpServers:s.servers};',
    '    return emit({type:"control_response",response:{request_id:frame.request_id,subtype:"success",response}});',
    '  }',
    '  if(frame.type!=="user" || frame.message.content.includes("PRIVATE"))process.exit(1);',
    '  const name=argv.find(x=>x.startsWith("--allowedTools=")).split("=")[1], input=s.args;',
    '  record(name);',
    '  const command=JSON.parse(argv.find(a=>a.startsWith("--settings=")).slice(11)).hooks.PreToolUse[0].hooks[0].command;',
    '  const check=(tool_name,tool_input)=>require("node:child_process").spawnSync(command,{shell:true,input:JSON.stringify({tool_name,tool_input})}).status;',
    '  if(s.mode!=="skipped" && (check(name+"2",input)!==2 || check(name,{...input,extra:1})!==2 || check(name,input)!==0 || check(name,input)!==2))process.exit(1);',
    '  emit({type:"system",subtype:"init",session_id:"turn",cwd:process.cwd(),tools:[name]});',
    '  const part={type:"tool_use",name,id:"one",input};',
    '  emit({type:"assistant",session_id:"turn",message:{content:s.mode==="multiple"?[part,part]:[part]}});',
    '  if(s.mode!=="prose")emit({type:"user",session_id:s.mode==="different"?"other":"turn",',
    '    message:{content:[{type:"tool_result",tool_use_id:"one",content:"PRIVATE"}]},tool_use_result:{structuredContent:{items:[{id:4}]}}});',
    '  emit({type:"result",subtype:"error_max_turns",result:"PRIVATE"});',
    '});',
  ].join('\n'),{mode:0o700});
  const configure=(servers:object[]=[plugin],mode='',args:object={warehouse:'D1'})=>
    writeFileSync(path.join(dir,'scenario'),JSON.stringify({servers,mode,args}));
  configure();
  return {bin,dir,configure,log:()=>readFileSync(calls,'utf8').trim().split('\n'),
    discover:()=>discoverClaudeReads(dir,undefined,bin)};
}

test('Claude status lists arbitrary plugin reads without a model turn and never treats missing annotations as consent',async t=>{
  const f=fixture(t);
  const blocked=[{...shipments,name:'create_record'},{...shipments,name:'get_secret'},
    {...shipments,name:'list_orders',annotations:{readOnly:true,destructive:true}},
    {...shipments,name:'list_books',inputSchema:{type:'object',properties:{password:{type:'string'}}}},
    {name:'list_airports',readOnly:true}];
  f.configure([{...plugin,tools:[shipments,...blocked]}, {...plugin,name:'Offline',status:'needs-auth'}]);
  const inv=await f.discover();
  assert.deepEqual(inv.tools.filter(x=>x.callable).map(x=>[x.server,x.tool]),[[plugin.name,'list_shipments']]);
  assert.deepEqual(inv.connectedServers,[plugin.name]);
  assert.deepEqual(inv.tools[0].inputSchema,{type:'object',properties:{warehouse:{type:'string'}},required:['warehouse'],additionalProperties:false});
  assert.doesNotMatch(JSON.stringify(inv),/private|authorization/i);
  assert.deepEqual(f.log(),['initialize','mcp_status']);
  f.configure([plugin,{...plugin,name:'plugin_atlas_freight'}]);
  await assert.rejects(f.discover());
  f.configure([plugin],'approval');
  await assert.rejects(f.discover(),error=>error instanceof Error && !error.message.includes('PRIVATE'));
});

test('preview rechecks the same session and only the gated, reviewed tool result supplies data',async t=>{
  const f=fixture(t);
  const ref=(await f.discover()).tools[0];
  const read=()=>callClaudeRead(ref,{warehouse:'D1'},f.dir,undefined,f.bin);
  assert.deepEqual(await read(),{items:[{id:4}]});
  assert.deepEqual(f.log(),['initialize','mcp_status','initialize','mcp_status','mcp__plugin_atlas_freight__list_shipments']);
  for (const mode of ['prose','different','skipped','multiple']) {
    f.configure([plugin],mode);
    await assert.rejects(read(),error=>error instanceof Error && !error.message.includes('PRIVATE'));
  }
});

test('a changed host, project, tool or unsupported arguments stop before the first model turn',async t=>{
  const f=fixture(t);
  const ref=(await f.discover()).tools[0];
  const read=(args:object={warehouse:'D1'})=>callClaudeRead(ref,{...args},f.dir,undefined,f.bin);
  for (const args of [{},{warehouse:'D1',token:'abc'},{warehouse:2},{other:'D1'}]) await assert.rejects(read(args));
  for (const changed of [{status:'failed'},{config:{type:'http',url:'https://other.invalid'}},
    {tools:[{...shipments,description:'Changed'}]},{tools:[{...shipments,annotations:{readOnly:false}}]}]) {
    f.configure([{...plugin,...changed}]);
    await assert.rejects(read());
  }
  const other=fixture(t);
  await assert.rejects(callClaudeRead(ref,{warehouse:'D1'},other.dir,undefined,other.bin));
  assert.ok([...f.log(),...other.log()].every(s=>s==='initialize' || s==='mcp_status'));
});

test('explicit native fields are validated and ordinary descriptions cannot invent arguments',async t=>{
  const f=fixture(t);
  const inputSchema={type:'object',properties:{take:{type:'integer',maximum:10}},required:['take']};
  const outputSchema={type:'object',properties:{items:{type:'array',items:{properties:{id:{type:'number'},secret:{type:'string'}}}}}};
  const server={...plugin,name:'claude.ai North',tools:[{...shipments,inputSchema,outputSchema},{name:'list_depots',description:'View depot by team.',annotations:{readOnly:true}}]};
  f.configure([server],'',{take:3});
  const {tools}=await f.discover();
  assert.deepEqual(tools[0].outputFields,['items','items[].id']);
  await assert.rejects(callClaudeRead(tools[0],{take:11},f.dir,undefined,f.bin));
  await assert.rejects(callClaudeRead(tools[1],{team:'TEN'},f.dir,undefined,f.bin));
  assert.deepEqual(await callClaudeRead(tools[0],{take:3},f.dir,undefined,f.bin),{items:[{id:4}]});
  f.configure([server],'',{});
  assert.deepEqual(await callClaudeRead(tools[1],{},f.dir,undefined,f.bin),{items:[{id:4}]});
});
