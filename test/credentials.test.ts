// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';

test('scratch mode never consumes environment secrets or contacts the Keychain', async () => {
  const old = { mode: process.env.NETHOS_NO_SECRETS, key: process.env.NETHOS_TEST_SECRET, api: process.env.ANTHROPIC_API_KEY, path: process.env.PATH };
  process.env.NETHOS_NO_SECRETS = '1';
  process.env.NETHOS_TEST_SECRET = 'fixture-only';
  process.env.ANTHROPIC_API_KEY = 'fixture-only';
  // If this safeguard regresses, no system credential command is reachable from the test.
  process.env.PATH = '/nonexistent-nethos-test-bin';
  try {
    const { readSecret, saveSecret } = await import('../src/core/keychain');
    const { readApiKey } = await import('../src/core/agent/api');
    assert.deepEqual(await readSecret('fixture', ['NETHOS_TEST_SECRET']), {});
    assert.equal(await saveSecret('fixture', 'fixture-only'), false);
    assert.equal(await readApiKey(), undefined);
  } finally {
    for (const [key, value] of Object.entries({ NETHOS_NO_SECRETS: old.mode, NETHOS_TEST_SECRET: old.key, ANTHROPIC_API_KEY: old.api, PATH: old.path })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
