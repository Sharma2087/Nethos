// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { PROFILE } from './profile';
import { productEnv } from './product-env';
import { run } from './util';

/**
 * Secrets Nethos keeps for you (CI tokens, tracker tokens), in the macOS
 * Keychain under one service. An environment variable always wins.
 */

const SERVICE = PROFILE.service;

export async function readSecret(account: string, env: string[] = []): Promise<{ value?: string; source?: 'env' | 'keychain' }> {
  if (productEnv('NO_SECRETS') === '1') return {};
  for (const k of env) if (process.env[k]) return { value: process.env[k], source: 'env' };
  const res = await run('security', ['find-generic-password', '-s', SERVICE, '-a', account, '-w'], { timeoutMs: 5000 });
  const value = res.code === 0 ? res.stdout.trim() : '';
  return value ? { value, source: 'keychain' } : {};
}

/** Treat a missing entry as already removed. Other errors require a retry. */
export async function removeSecret(account: string): Promise<boolean> {
  if (productEnv('NO_SECRETS') === '1') return false;
  const res = await run('security', ['delete-generic-password', '-s', SERVICE, '-a', account], { timeoutMs: 5000 });
  return res.code === 0 || res.code === 44;
}

/** Saves a secret, or removes it when `value` is empty. */
export async function saveSecret(account: string, value: string): Promise<boolean> {
  if (productEnv('NO_SECRETS') === '1') return false;
  if (!value) {
    await removeSecret(account);
    return true;
  }
  const res = await run('security', ['add-generic-password', '-U', '-s', SERVICE, '-a', account, '-w', value], { timeoutMs: 5000 });
  return res.code === 0;
}
