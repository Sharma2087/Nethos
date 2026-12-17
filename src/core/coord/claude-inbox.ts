// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { createConnection } from 'node:net';
import path from 'node:path';
import type { Session } from '../types';
import { run } from '../util';
import { freshStatus } from '../status';
import { claudeLiveState } from '../sources/claude';
import { canSend, checkReplyCheckout, replyIdentity } from './deliver';

/** Claude Code local peer inbox, for an explicit Send from the reader only.
 * https://code.claude.com/docs/en/cross-session-messaging#the-sessions-inbox-socket
 * The registry and message shape are version-specific. Never guess an address,
 * claim another sender's privileges or pass a credential. */
export function eligibleClaude(s: Session) {
  return s.tool === 'claude' && !!s.live && !!s.projectId && !!s.transcriptPath &&
    !s.meta?.previousFor && freshStatus(s.status,Date.now()) && canSend({...s,live:false},true,false).ok;
}

type Row = Awaited<ReturnType<typeof claudeLiveState>>;
type Listener = (pid:number, file:string) => Promise<boolean>;
const ownsListener: Listener = async (pid,file) => {
  // Only the registered process, and only local Unix endpoints.
  const bin = process.platform === 'darwin' ? '/usr/sbin/lsof' : '/usr/bin/lsof';
  const listed = await run(bin,['-nP','-a','-p',String(pid),'-U','-Fn'], {timeoutMs:1500,maxBuffer:128*1024});
  const lines = listed.stdout.split('\n');
  return listed.code === 0 && lines.includes('p'+pid) &&
    lines.some(line => line === 'n'+file || line.startsWith('n'+file+' type='));
};

const changed = () => Error('Claude’s connection changed. Your draft is still here.');
const uncertain = () => Error('Couldn’t confirm the reply. Check the conversation before retrying.');

export class ClaudeInbox {
  private verified?: {key:string; at:number};
  constructor(private readonly lookup: (id:string)=>Promise<Row> = claudeLiveState,
    private readonly listening:Listener = ownsListener) {}

  private async resolve(s:Session) {
    if (!eligibleClaude(s) || !process.getuid) return;
    const row = await this.lookup(s.nativeId);
    if (!row || row.sessionId !== s.nativeId || row.ambiguous || !row.alive || row.status !== 'idle' ||
        row.waitingFor || row.peerProtocol !== 1 || !row.registryFile || !row.messagingSocketPath ||
        !Number.isSafeInteger(row.pid) || row.pid <= 0 || !Number.isSafeInteger(row.startedAt) ||
        !row.cwd || !path.isAbsolute(row.cwd) || !path.isAbsolute(row.messagingSocketPath) ||
        path.basename(row.registryFile) !== String(row.pid)+'.json') return;
    const file = row.messagingSocketPath;
    const [registry,socket,folder,expected] = await Promise.all([
      lstat(row.registryFile), lstat(file), realpath(row.cwd), realpath(s.worktreePath ?? s.cwd),
    ]);
    // A terminal may have been opened in a subdirectory of the checkout.
    if (folder !== expected && (!folder.startsWith(expected + path.sep) || folder !== await realpath(s.cwd))) return;
    if (!registry.isFile() || !socket.isSocket() || registry.uid !== process.getuid() ||
        socket.uid !== process.getuid() || (registry.mode & 0o022)) return;
    const key = createHash('sha256').update(JSON.stringify([replyIdentity(s),row.pid,row.startedAt,
      folder,file,socket.dev,socket.ino,socket.birthtimeMs])).digest('hex');
    return {key,file,pid:row.pid};
  }

  async target(s:Session) {
    try {
      const endpoint = await this.resolve(s);
      if (!endpoint) return;
      if (this.verified?.key === endpoint.key && Date.now()-this.verified.at < 15_000) return endpoint.key;
      if (!await this.listening(endpoint.pid,endpoint.file)) return;
      this.verified = {key:endpoint.key,at:Date.now()};
      return endpoint.key;
    } catch { return; }
  }

  async send(s:Session, key:string, text:string, check:()=>void) {
    if (!text.trim() || Buffer.byteLength(text) > 32 * 1024) throw Error('Use a reply of up to 32 KB.');
    const endpoint = await this.resolve(s).catch(()=>undefined);
    if (!endpoint || endpoint.key !== key || !await this.listening(endpoint.pid,endpoint.file)) {
      this.verified = undefined;
      throw changed();
    }
    await checkReplyCheckout(s);
    check();
    const data = JSON.stringify({type:'user',message:{role:'user',content:text}})+'\n';
    await new Promise<void>((resolve,reject)=>{
      const connection = createConnection({path:endpoint.file});
      let writing = false, finished = false;
      const finish = (error?:Error) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        connection.destroy();
        if (error) reject(error); else resolve();
      };
      const failed = () => finish(writing ? uncertain() : changed());
      const timer = setTimeout(failed,4000);
      connection.once('error',failed);
      connection.once('close',failed);
      connection.once('connect',async ()=>{
        try {
          if (await this.target(s) !== key || finished) return failed();
          check();
          writing = true;
          connection.end(data,(error?:Error)=>finish(error ? uncertain() : undefined));
        } catch (error) { finish(writing ? uncertain() : error as Error); }
      });
    });
  }
}
