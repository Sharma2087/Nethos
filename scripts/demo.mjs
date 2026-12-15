// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

// One disposable profile for a walkthrough. Never inherit provider keys or
// redirect writes into the user's normal desktop or coding-tool profiles.
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import { desktop } from './launch.mjs';

const home = mkdtempSync(join(tmpdir(), 'nethos-demo-'));
const data = join(home,'profile');
try {
  mkdirSync(data);
  writeFileSync(join(data,'settings.json'), JSON.stringify({
    refreshSeconds: 0,
    sources: {claude:false, codex:false, cursor:false},
    agent: {provider:'anthropic-api', claudePath:join(home,'disabled'), codexPath:join(home,'disabled')},
  }));
  writeFileSync(join(data,'desktop-guide.json'), JSON.stringify({seen:true,enabled:true}));
  console.log('Temporary workspace. On Home, choose Explore sample workspace. Quit Nethos to discard the profile.');
  const {binary,args} = desktop();
  const result = spawnSync(binary, [...args, '--port=0', '--user-data-dir='+join(home,'desktop')], {
    stdio:'inherit', env:{
      HOME:home, TMPDIR:home, PATH:'/usr/bin:/bin:/usr/sbin:/sbin', LANG:'en_US.UTF-8',
      NETHOS_DATA:data, NETHOS_NO_SECRETS:'1',
      NETHOS_CLAUDE_HOME:join(home,'claude'), NETHOS_CODEX_HOME:join(home,'codex'),
      NETHOS_CURSOR_DB:join(home,'cursor.db'), NETHOS_CURSOR_PROJECTS:join(home,'cursor'),
    },
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(home, {recursive:true, force:true});
}
