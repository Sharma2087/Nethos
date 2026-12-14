// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync,readFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import type {PhoneLauncher} from '../server/away';

/** Only the optional preview build recognizes a matching companion beside the Mac app.
 *  The renderer never supplies a path, command or environment. */
export function phoneLauncher(digest:string, path=resolve(dirname(process.execPath),'../../..','Nethos Remote.cjs')):PhoneLauncher|undefined {
  if (!/^[0-9a-f]{64}$/.test(digest)) return;
  function installed() {
    try {
      const file=lstatSync(path,{throwIfNoEntry:false});
      return !!file?.isFile() && file.size>0 && file.size<=12*1024*1024;
    } catch { return false; }
  }
  return {
    installed,
    open(receive,closed) {
      if (!installed()) throw Error('Put the matching Nethos Remote companion beside the Mac app.');
      const bytes=readFileSync(path);
      if (createHash('sha256').update(bytes).digest('hex')!==digest)
        throw Error('The companion does not match this desktop build. Install the matching pair.');
      // Execute only the verified bytes. Do not reopen the file or pass the desktop environment.
      const child=spawn(process.execPath,['-'],{
        stdio:['pipe','ignore','ignore','ipc'], cwd:'/',
        env:{ELECTRON_RUN_AS_NODE:'1',HOME:process.env.HOME,TMPDIR:process.env.TMPDIR,PATH:'/usr/bin:/bin:/usr/sbin:/sbin'}
      });
      child.on('message',receive);
      child.once('error',closed);
      child.once('exit',closed);
      child.once('disconnect',closed);
      child.stdin!.once('error',closed);
      child.stdin!.end(bytes);
      return {
        send(message) {
          if (!child.connected || !child.send) return false;
          return child.send(message,err=>{if(err) closed();});
        },
        close() {
          if (child.connected) child.disconnect();
        }
      };
    }
  };
}
