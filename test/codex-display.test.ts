// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexDisplay } from '../ui/src/codexDisplay';

const notification = (text: string) =>
  '<heartbeat> <automation_id>600bfa60-5452-4cd9-962a-c747fcbea149</automation_id>\n' +
  '<decision>NOTIFY</decision> <message>' + text + '</message> </heartbeat>';

test('Codex notifications show the message and keep its Markdown intact', () => {
  const reply = 'Checkpoint `aa84fcedb`\n\n- **RLY-102** passed\n- [Review](https://example.org/review)\n\n2 < 5 &amp; 7 > 3';
  assert.equal(codexDisplay(notification(reply)), reply);
  assert.equal(codexDisplay(notification('\r\n    code\r\n')), '    code');
});

test('Codex examples, prose and other markup are left alone', () => {
  const example = notification('Review this');
  for (const original of [
    'Example\n' + example, example + '\nOther text', '```xml\n' + example + '\n```',
    '  <message>Test</message>  ', '<heartbeat>hello</heartbeat>', '<details>Tests</details>',
    example + example, notification(example), notification(' '), example.slice(0, -1),
    example.replace('NOTIFY', 'OTHER'), example.replace('<message>', '<message class="test">'),
  ]) assert.equal(codexDisplay(original), original);
});
