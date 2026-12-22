// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import { recordClaudeRun } from '../agent/usage';
import { quietEnv } from '../follow/claude';
import { claudeReadGate, rawClaudeResult } from '../health/connector';
import { loadSettings } from '../settings';
import { toolKey } from '../tools';
import { canonical, object, outputFields, supportedWidgetInput, validateWidgetArguments } from './provider-schema';
import { resolveHost, widgetReadName, type WidgetInventory, type WidgetSourceTool, type WidgetToolRef } from './providers';

type Row = Record<string, unknown>;
type Read = { ref: WidgetToolRef; args: Row };
class ClaudeWidgetError extends Error {}
const unavailable = () => new ClaudeWidgetError('Claude Code couldn’t confirm its read tools. Check its connection and refresh.');
const changed = () => new ClaudeWidgetError('This Claude Code read changed. Refresh tools and review the widget again.');
const invalid = () => new ClaudeWidgetError('Claude Code didn’t return verified records. Check this tool and its filters.');
const serverName = /^[\w. :()-]{1,150}$/;
const method = /^[\w.-]{1,150}$/;
const wireName = (server: string, tool: string) => 'mcp__' + toolKey(server) + '__' + toolKey(tool);

/** Claude's mcp_status usually omits schemas. Accept only explicit field contracts,
 * never guesses from natural language, defaults, examples or a model's verdict. */
function contract(tool: Row, description: string): unknown {
  if (Object.hasOwn(tool, 'inputSchema')) return tool.inputSchema;
  const properties: Row = {};
  const required: string[] = [];
  const section = /(?:^|\n)\s*(?:args|arguments|parameters|inputs):\s*\n([\s\S]*)/i.exec(description);
  if (section) {
    for (const line of section[1].split('\n')) {
      const match = /^\s*(?:[-*]\s*)?([a-zA-Z][\w-]{0,63})\s*\((string|integer|number|boolean)(?:,\s*(required|optional))?\)\s*:/i.exec(line);
      if (!match) break;
      if (Object.hasOwn(properties,match[1])) return;
      properties[match[1]] = {type:match[2].toLowerCase()};
      if (match[3]?.toLowerCase()==='required') required.push(match[1]);
    }
  }
  return {type:'object',properties,required,additionalProperties:false};
}

// Only a digest of the source identity leaves this process. Never expose server
// configuration (which can contain headers), transport diagnostics, or hook output.
function identity(server:Row) {
  const config = object(server.config) ? server.config : {};
  return createHash('sha256').update(canonical([server.scope,server.source,server.serverInfo,
    config.type,config.id,config.command,config.args,config.url])).digest('hex');
}

function catalog(cwd:string, rows:unknown):WidgetInventory {
  if (!Array.isArray(rows) || rows.length>512) throw unavailable();
  const tools:WidgetSourceTool[]=[];
  const servers:string[]=[], connectedServers:string[]=[];
  const names=new Set<string>();
  const wires=new Set<string>();
  let complete=true;
  for (const server of rows) {
    if (!object(server) || typeof server.name!=='string') throw unavailable();
    const name=server.name;
    const key=toolKey(name);
    if (names.has(key)) throw unavailable();
    names.add(key);
    if (!serverName.test(name) || key.includes('__')) continue;
    servers.push(name);
    if (server.status==='pending') complete=false;
    if (server.status!=='connected') continue;
    connectedServers.push(name);
    if (!Array.isArray(server.tools)) {complete=false;continue;}
    const source=identity(server);
    const prefix='mcp__'+key+'__';
    for (const entry of server.tools) {
      if (tools.length>=2000 || !object(entry) || typeof entry.name!=='string') throw unavailable();
      const tool=entry.name.startsWith(prefix) ? entry.name.slice(prefix.length) : entry.name;
      const wire=wireName(name,tool);
      if (wires.has(wire)) throw unavailable();
      wires.add(wire);
      if (!method.test(tool) || tool.includes('__')) continue;
      const raw=typeof entry.description==='string' ? entry.description : '';
      const description=/https?:\/\/|\bbearer\s|(?:password|token|secret|authorization|api[_ -]?key)["']?\s*[:=]/i.test(raw) ? '' : raw.slice(0,500);
      const schema=contract(entry,raw);
      const a=entry.annotations;
      const reason=!object(a) || a.readOnly!==true || (a.destructive!==undefined && a.destructive!==false) ||
        a.destructiveHint===true || a.readOnlyHint===false || !widgetReadName(tool) ? 'Claude Code hasn’t verified this as a read-only operation.' :
        !supportedWidgetInput(schema) ? 'The tool needs fields that widgets can’t verify.' : undefined;
      const fingerprint=reason ? '' : createHash('sha256').update(canonical(['claude',cwd,name,source,tool,raw,a,schema,entry.outputSchema])).digest('hex');
      const fields=reason ? undefined : outputFields(entry.outputSchema);
      tools.push({provider:'claude',server:name,tool,description:reason ? '' : description,callable:!reason,reason,
        fingerprint,...(fields && {outputFields:fields}),inputSchema:reason ? {} : schema as Row});
    }
  }
  return {provider:'claude',servers,connectedServers,tools,complete};
}

// Agent SDK stdio control requests: initialize, then mcp_status. Discovery never
// sends a user message. Preview and refresh recheck the source in the very same
// process before its sole permitted turn. Never answer a host approval request.
async function session<T>(root:string, signal:AbortSignal|undefined, fixture:string|undefined, read:Read|undefined,
  visit:(inventory:WidgetInventory,execute:()=>Promise<unknown>)=>Promise<T>):Promise<T> {
  signal?.throwIfAborted();
  const cwd=realpathSync(root);
  const bin=resolveHost('claude',fixture);
  const deadline=AbortSignal.timeout(read ? 130_000 : 40_000);
  const stop=signal ? AbortSignal.any([signal,deadline]) : deadline;
  const model=loadSettings().agent.quickModel || 'haiku';
  const dir=mkdtempSync(path.join(tmpdir(),'nethos-claude-widget-'));
  try {
    const tool=read ? wireName(read.ref.server,read.ref.tool) : '';
    const gate=read && claudeReadGate(dir,tool,read.args);
    const settings=gate?.settings ?? {hooks:{PreToolUse:[{matcher:'*',hooks:[{type:'command',command:'exit 2'}]}]}};
    const child=spawn(bin,['-p','--verbose','--input-format','stream-json','--output-format','stream-json',
      '--no-session-persistence','--permission-mode','dontAsk','--tools','','--max-turns','1','--model',model,
      '--settings='+JSON.stringify(settings),...(read ? ['--allowedTools='+tool] : [])],
      {cwd,env:{...quietEnv(bin),ENABLE_TOOL_SEARCH:'false'},signal:stop,killSignal:'SIGKILL',stdio:['pipe','pipe','ignore']});
    const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
    const stream=lines[Symbol.asyncIterator]();
    let bytes=0, failed=false;
    const fail=()=>{failed=true;child.kill('SIGKILL');lines.close();};
    child.on('error',fail);
    child.stdin.on('error',fail);
    child.stdout.on('error',fail);
    child.stdout.on('data',part=>{if ((bytes+=Buffer.byteLength(part))>32*1024*1024) fail();});
    const next=async()=>{
      const {value,done}=await stream.next();
      if (done || failed || stop.aborted || Buffer.byteLength(value)>6*1024*1024) throw unavailable();
      const event=JSON.parse(value);
      if (!object(event) || event.type==='control_request') throw unavailable();
      return event;
    };
    async function request(subtype:'initialize'|'mcp_status') {
      const request_id=randomUUID();
      child.stdin.write(JSON.stringify({type:'control_request',request_id,request:{subtype}})+'\n');
      for (;;) {
        const e=await next();
        if (e.type==='system' || e.type==='keep_alive') continue;
        const r=e.response;
        if (e.type!=='control_response' || !object(r) || r.request_id!==request_id || r.subtype!=='success' || !object(r.response))
          throw unavailable();
        return r.response;
      }
    }
    async function execute() {
      if (!read || !gate || stop.aborted) throw invalid();
      const events:string[]=[];
      let ok=false,sessionId='',receipt='',callId='';
      try {
        child.stdin.write(JSON.stringify({type:'user',session_id:'',parent_tool_use_id:null,message:{role:'user',content:gate.prompt}})+'\n');
        for (;;) {
          const event=await next();
          if (event.type==='system' && event.subtype==='init') {
            if (sessionId || event.cwd!==cwd || typeof event.session_id!=='string' || !Array.isArray(event.tools) ||
              event.tools.filter(n=>n===tool).length!==1) throw invalid();
            sessionId=event.session_id;
          }
          if (event.type==='result') {
            receipt=JSON.stringify(event);
            if ((event.session_id && event.session_id!==sessionId) ||
              (event.subtype!=='success' && event.subtype!=='error_max_turns')) throw invalid();
            break;
          }
          if (event.type!=='assistant' && event.type!=='user') continue;
          if (!sessionId || event.session_id!==sessionId || event.parent_tool_use_id) throw invalid();
          if (object(event.message) && Array.isArray(event.message.content)) {
            for (const part of event.message.content) {
              if (part?.type==='tool_use') {
                if (callId || event.type!=='assistant' || part.name!==tool || !part.id || typeof part.id!=='string') throw invalid();
                callId=part.id;
              }
              if (part?.type==='tool_result' && (event.type!=='user' || !callId || part.tool_use_id!==callId || part.is_error)) throw invalid();
            }
          }
          events.push(JSON.stringify(event));
        }
        if (!callId || !existsSync(gate.marker)) throw invalid();
        const out=rawClaudeResult(events.join('\n'),tool,read.args);
        if ((!object(out) && !Array.isArray(out)) || Buffer.byteLength(canonical(out))>1024*1024) throw invalid();
        ok=true;
        return out;
      } catch {throw invalid();}
      finally {recordClaudeRun(receipt,'Tool check',model,!ok);}
    }
    try {
      await request('initialize');
      const until=Date.now()+12_000;
      let rows=(await request('mcp_status')).mcpServers;
      while (Array.isArray(rows) && rows.some(r=>r?.status==='pending' && (!read || r.name===read.ref.server)) && Date.now()<until) {
        await wait(500,undefined,{signal:stop});
        rows=(await request('mcp_status')).mcpServers;
      }
      return await visit(catalog(cwd,rows),execute);
    } finally {
      lines.close();
      child.stdin.end();
      child.kill();
    }
  } catch (error) {
    if (stop.aborted) throw new Error('Claude Code tool check was cancelled or timed out.');
    if (error instanceof ClaudeWidgetError) throw error;
    throw unavailable();
  } finally {rmSync(dir,{recursive:true,force:true});}
}

export function discoverClaudeReads(cwd:string,signal?:AbortSignal,fixtureBinary?:string):Promise<WidgetInventory> {
  return session(cwd,signal,fixtureBinary,undefined,async inventory=>inventory);
}

export async function callClaudeRead(ref:WidgetToolRef,args:Row,cwd:string,signal?:AbortSignal,fixtureBinary?:string):Promise<unknown> {
  if (ref.provider!=='claude' || !serverName.test(ref.server) || !method.test(ref.tool) ||
    !widgetReadName(ref.tool) || !/^[a-f0-9]{64}$/.test(ref.fingerprint)) throw changed();
  const read={ref:{...ref},args:structuredClone(args)};
  return session(cwd,signal,fixtureBinary,read,async (inventory,execute)=>{
    const current=inventory.tools.find(t=>t.server===read.ref.server && t.tool===read.ref.tool);
    if (!current?.callable || current.fingerprint!==read.ref.fingerprint) throw changed();
    try {validateWidgetArguments(read.args,current.inputSchema);}
    catch {throw new ClaudeWidgetError('Check the filters for this Claude Code read.');}
    return execute();
  });
}
