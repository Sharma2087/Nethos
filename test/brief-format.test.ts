// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatNote } from '../src/server/brief-format';

const input=JSON.stringify([{kind:'thread',title:'Batch retry',excerpt:{text:'Keep the old retry limit?'}}]);
const points=['The retry tests passed. Staging is still pending.','MR !41 landed on main.'];
const fence=(syntax:string,body:string)=>'```'+syntax+'\n'+body+'\n```';

test('complete list wrappers preserve whole points and qualifiers',()=>{
  const markdown='## Daily handoff\n- The retry tests passed.\n  Staging is still pending.\n---\n**Key changes:**\n2) MR !41 landed on `main`.';
  for (const response of [
    markdown,
    fence('markdown',markdown),
    fence('','• '+points.join('\n• ')),
    JSON.stringify(points),
    fence('json',JSON.stringify({bullets:['- The retry tests passed.\nStaging is still pending.',points[1]]})),
  ]) assert.deepEqual(formatNote(response,input),{text:points.join('\n')});
});

test('agent attribution and typography cannot turn a copied title or exchange into a summary',()=>{
  const copies=['@Codex — “Keep the old retry limit?”','**Claude Code**: Batch retry.','[Cursor] replied – Keep the old retry limit?'];
  assert.equal(formatNote(JSON.stringify(copies),input).reason,'invalid');
  assert.deepEqual(formatNote(JSON.stringify([...copies,points[1]]),input),{text:points[1]});
});

test('a list wrapper cannot introduce executable content, private data or unsupported structures',()=>{
  for (const response of [
    fence('sh','- echo hello'),fence('text','echo hello\n- An update'),fence('json','{broken}'),
    JSON.stringify({bullets:[{text:'unknown'}]}),
    JSON.stringify([points[0],'https://example.invalid/']),
    '["\\u003cscript\\u003e"]','["\\u002fUsers/example/test"]',
    '- **secret**: fake','- Use [file](./private)','- **Bearer** example',
  ]) assert.deepEqual(formatNote(response,input),{reason:'invalid'});
});
