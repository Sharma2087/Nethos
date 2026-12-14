// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkChoice, claudeLabel, effortFor, parseClaudeHelp, parseCodexCatalog, parseCodexConfig, type ToolModels } from '../src/core/models';
import { replyArgs } from '../src/core/coord/deliver';
import { childEnv, claudeAskArgs, codexAskArgs } from '../src/core/agent/cli';

test('Codex’s own catalog becomes the picker: listed models in its order, each with its efforts', () => {
  const models = parseCodexCatalog({
    models: [
      { slug: 'gpt-b', display_name: 'B', priority: 2, visibility: 'list', default_reasoning_level: 'medium', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }, { effort: 'max' }] },
      { slug: 'gpt-a', display_name: 'A', priority: 1, visibility: 'list', default_reasoning_level: 'low', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'ultra' }], description: 'Fast' },
      { slug: 'internal-review', display_name: 'Review', priority: 3, visibility: 'hide', supported_reasoning_levels: [{ effort: 'low' }] },
      { slug: 'bad slug; rm', display_name: 'x', visibility: 'list' },
    ],
  });
  assert.deepEqual(
    models.map((m) => m.id),
    ['gpt-a', 'gpt-b'],
    'hidden and malformed ones are left out',
  );
  assert.deepEqual(models[0].efforts, ['low', 'ultra']);
  assert.equal(models[0].defaultEffort, 'low');
  assert.equal(models[0].note, 'Fast');
  assert.deepEqual(parseCodexCatalog({}), []);
  assert.deepEqual(parseCodexCatalog('nonsense'), []);
});

test('Codex’s defaults are read from the top of its config only', () => {
  const toml = 'approval = "x"\nmodel = "gpt-6.1-sol"\n\nmodel_reasoning_effort = "ultra"\n\n[profiles.other]\nmodel = "gpt-other"\n';
  assert.deepEqual(parseCodexConfig(toml), { model: 'gpt-6.1-sol', effort: 'ultra' });
  assert.deepEqual(parseCodexConfig('[profiles.x]\nmodel = "y"\n'), { model: undefined, effort: undefined });
});

test('Claude Code’s help gives its latest-model names and its effort levels', () => {
  const help = `  --effort <level>                      Effort level for the current session
                                        (low, medium, high, xhigh, max)
  --model <model>                       Model for the current session. Provide
                                        an alias for the latest model (e.g.
                                        'fable', 'opus', or 'sonnet') or a
                                        model's full name.
  -n, --name <name>                     Set a display name ('not-a-model')`;
  assert.deepEqual(parseClaudeHelp(help), { aliases: ['fable', 'opus', 'sonnet'], efforts: ['low', 'medium', 'high', 'xhigh', 'max'] });
  assert.deepEqual(parseClaudeHelp('nothing here'), { aliases: [], efforts: [] });
});

test('Claude model ids read as names', () => {
  assert.equal(claudeLabel('claude-opus-5-5'), 'Opus 5.5');
  assert.equal(claudeLabel('claude-opus-5'), 'Opus 5');
  assert.equal(claudeLabel('claude-fable-5-1[1m]'), 'Fable 5.1 · 1M context');
  assert.equal(claudeLabel('claude-haiku-4-5-20251001'), 'Haiku 4.5');
  assert.equal(claudeLabel('my-gateway-model'), 'my-gateway-model');
});

test('a reply keeps the thread’s own model and effort unless you pick others', () => {
  const claude = { tool: 'claude', nativeId: 'abc', model: 'claude-opus-5-5', effort: 'xhigh' } as const;
  assert.deepEqual(replyArgs(claude), ['-p', '--resume', 'abc', '--model', 'claude-opus-5-5', '--effort', 'xhigh']);
  assert.deepEqual(replyArgs(claude, { model: 'sonnet', effort: 'low' }), ['-p', '--resume', 'abc', '--model', 'sonnet', '--effort', 'low']);
  assert.deepEqual(replyArgs(claude, { effort: 'max' }), ['-p', '--resume', 'abc', '--model', 'claude-opus-5-5', '--effort', 'max'], 'picking only the effort keeps the model');
  const codex = { tool: 'codex', nativeId: 'x1', model: 'gpt-6.1-sol', effort: 'ultra' } as const;
  assert.deepEqual(replyArgs(codex), ['exec', 'resume', '--skip-git-repo-check', '-m', 'gpt-6.1-sol', '-c', 'model_reasoning_effort="ultra"', 'x1', '-']);
  assert.deepEqual(replyArgs({ tool: 'codex', nativeId: 'x1' }), ['exec', 'resume', '--skip-git-repo-check', 'x1', '-'], 'nothing known: Codex’s own defaults');
  assert.deepEqual(replyArgs(claude, { model: 'bad model', effort: 'NOPE; x' }), ['-p', '--resume', 'abc', '--model', 'claude-opus-5-5', '--effort', 'xhigh'], 'a malformed pick falls back to the thread’s own');
});

test('answers run on the model and effort picked', () => {
  const c = claudeAskArgs({ system: 'S', model: 'opus', effort: 'high' });
  assert.equal(c[c.indexOf('--model') + 1], 'opus');
  assert.equal(c[c.indexOf('--effort') + 1], 'high');
  assert.ok(!claudeAskArgs({ system: 'S' }).includes('--effort'), 'nothing picked: the CLI’s own default');
  const x = codexAskArgs({ cwd: '/repo', model: 'gpt-6.1-sol', effort: 'ultra' });
  assert.deepEqual(x.slice(-5), ['-m', 'gpt-6.1-sol', '-c', 'model_reasoning_effort="ultra"', '-']);
  assert.deepEqual(codexAskArgs({ cwd: '/repo' }).slice(-3), ['-C', '/repo', '-']);
});

test('a pick the tool doesn’t have is refused before anything is sent', () => {
  const codex: ToolModels = {
    tool: 'codex',
    efforts: ['low', 'medium', 'max', 'ultra'],
    source: '',
    models: [
      { id: 'gpt-a', label: 'A', from: 'catalog', efforts: ['low', 'ultra'] },
      { id: 'gpt-luna', label: 'Luna', from: 'catalog', efforts: ['low', 'medium', 'max'] },
    ],
  };
  assert.equal(checkChoice(codex, 'gpt-a', 'ultra'), undefined);
  assert.match(checkChoice(codex, 'gpt-luna', 'ultra') ?? '', /doesn’t take “ultra”/);
  assert.match(checkChoice(codex, 'gpt-retired', 'low') ?? '', /doesn’t list gpt-retired/);
  assert.equal(checkChoice(codex, 'gpt-retired', undefined, { model: 'gpt-retired' }), undefined, 'the thread’s own model always passes');
  const claude: ToolModels = { tool: 'claude', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], source: '', models: [{ id: 'opus', label: 'Opus', from: 'alias', efforts: [] }] };
  assert.equal(checkChoice(claude, 'claude-some-new-model', 'max'), undefined, 'Claude has no full list, so a well-formed name goes to the CLI');
  assert.match(checkChoice(claude, 'opus', 'ultra') ?? '', /doesn’t take “ultra”/);
  assert.match(checkChoice(claude, 'bad model') ?? '', /doesn’t look right/);
});

test('another model keeps the thread’s effort only if it takes it', () => {
  const codex: ToolModels = {
    tool: 'codex',
    efforts: ['low', 'medium', 'max', 'ultra'],
    source: '',
    models: [
      { id: 'gpt-sol', label: 'Sol', from: 'catalog', efforts: ['low', 'max', 'ultra'], defaultEffort: 'low' },
      { id: 'gpt-luna', label: 'Luna', from: 'catalog', efforts: ['low', 'medium', 'max'], defaultEffort: 'medium' },
    ],
  };
  assert.equal(effortFor(codex, 'gpt-sol', 'ultra'), 'ultra');
  assert.equal(effortFor(codex, 'gpt-luna', 'ultra'), 'medium', 'Luna has no ultra: its own default instead');
  assert.equal(effortFor(codex, 'gpt-luna', undefined), 'medium');
  assert.equal(effortFor(codex, 'not-listed', 'ultra'), undefined, 'unknown model: nothing is assumed');
});

test('agent runs: the child environment takes no optional git locks and carries no nested-session markers', () => {
  process.env.CLAUDE_CODE_SESSION_ID = 'abc';
  process.env.CLAUDECODE = '1';
  try {
    const env = childEnv('/opt/tools/bin/claude');
    assert.equal(env.GIT_OPTIONAL_LOCKS, '0');
    assert.equal(env.CLAUDE_CODE_SESSION_ID, undefined);
    assert.equal(env.CLAUDECODE, undefined);
    assert.ok(env.PATH?.startsWith('/opt/tools/bin:'));
  } finally {
    delete process.env.CLAUDE_CODE_SESSION_ID;
    delete process.env.CLAUDECODE;
  }
});

test('Claude across Deep grants only file readers in named folders, with no shell or connected servers', () => {
  const dirs = [{ path: '/work/alpha', git: true }, { path: '/work/with space', git: true }, { path: '/work/notes', git: false }, ...['comma,here', 'quote"here', 'dollar$here', 'wild*here', 'pipe|here', 'line\nhere', "apostrophe'here", 'paren(here)'].map((name) => ({ path: `/work/${name}`, git: true }))];
  const args = claudeAskArgs({ system: 'S', dirs, model: 'fixture', effort: 'high' });
  assert.ok(args.includes('--add-dir') && args.includes('/work/notes'));
  assert.ok(args.includes('--strict-mcp-config'));
  assert.ok(args.includes('--restricted') && args.includes('--disable-slash-commands'));
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Grep,Glob');
  assert.equal(args[args.indexOf('--allowedTools') + 1], 'Read,Grep,Glob');
  assert.equal(args[args.indexOf('--disallowedTools') + 1], 'mcp__*');
  assert.deepEqual(JSON.parse(args[args.indexOf('--settings') + 1]), { disableAllHooks: true });
  assert.equal(args[args.indexOf('--model') + 1], 'fixture'); assert.equal(args[args.indexOf('--effort') + 1], 'high');
  assert.ok(!args.some((arg) => /Bash|Edit|Write/.test(arg)), 'a path cannot become a shell permission, even with metacharacters');
  const empty = claudeAskArgs({ system: 'S', dirs: [] });
  assert.ok(empty.includes('--strict-mcp-config') && !empty.includes('--add-dir'));
  assert.equal(empty[empty.indexOf('--allowedTools') + 1], 'Read,Grep,Glob');
  assert.ok(!claudeAskArgs({ system: 'S' }).includes('--add-dir'), 'ordinary project Deep keeps its original argument path');
});
