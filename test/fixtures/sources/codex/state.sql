-- The columns Nethos's Codex reader asks for, in a made-up database.
create table threads (
  id text primary key, rollout_path text, created_at integer, updated_at integer, source text, cwd text, title text,
  tokens_used integer, archived integer, git_branch text, cli_version text, first_user_message text, agent_nickname text,
  model text, reasoning_effort text, created_at_ms integer, updated_at_ms integer, thread_source text, name text,
  originator text, attached_thread_parent_id text
);
create table projects (id text primary key, name text);
create table project_roots (project_id text, path text);
insert into projects values ('p1', 'Alpha');
insert into project_roots values ('p1', '@ROOT@/work/alpha');
-- x1: mid-turn (a lock file is held, a tool call has no output yet)
insert into threads values ('x1', '@ROOT@/codex/rollouts/x1.jsonl', @S-900@, @S-60@, 'vscode', '@ROOT@/work/alpha', 'Speed up the importer', 1200, 0, 'feature/importer', '0.166.0', 'Speed up the importer', null, 'gpt-test', 'medium', @MS-900@, @MS-60@, null, null, 'codex_desktop', null);
-- x2: handed back with a question
insert into threads values ('x2', '@ROOT@/codex/rollouts/x2.jsonl', @S-7200@, @S-3600@, 'vscode', '@ROOT@/work/alpha', 'Rename the config keys', 800, 0, 'chore/config', '0.166.0', 'Rename the config keys', null, 'gpt-test', 'low', @MS-7200@, @MS-3600@, null, 'Config rename', 'codex_desktop', null);
-- x3: finished; you had answered its question form earlier in the turn
insert into threads values ('x3', '@ROOT@/codex/rollouts/x3.jsonl', @S-9000@, @S-5400@, 'vscode', '@ROOT@/work/alpha', 'Pick a database', 500, 0, 'feature/db', '0.165.0', 'Pick a database', null, 'gpt-test', null, @MS-9000@, @MS-5400@, null, null, 'codex_desktop', null);
-- x4: a subagent of x1
insert into threads values ('x4', '@ROOT@/codex/rollouts/x4.jsonl', @S-800@, @S-700@, '{"subagent":{"thread_spawn":{"parent_thread_id":"x1"}}}', '@ROOT@/work/alpha', 'Read the importer tests', 90, 0, 'feature/importer', '0.166.0', 'Read the importer tests', 'Scout', 'gpt-test', null, @MS-800@, @MS-700@, 'subagent', null, 'codex_desktop', null);
-- x5: a review pass
insert into threads values ('x5', '@ROOT@/codex/rollouts/x5.jsonl', @S-600@, @S-500@, 'vscode', '@ROOT@/work/alpha', 'Review', 40, 0, 'feature/importer', '0.166.0', '', null, 'gpt-test', null, @MS-600@, @MS-500@, 'guardian_review', null, 'codex_desktop', 'x1');
-- x6: a scripted run
insert into threads values ('x6', '@ROOT@/codex/rollouts/x6.jsonl', @S-400@, @S-300@, 'exec', '@ROOT@/work/alpha', 'Say hello', 10, 0, null, '0.166.0', 'Say hello', null, 'gpt-test', null, @MS-400@, @MS-300@, null, null, 'codex_exec', null);
-- x7: archived, so never listed
insert into threads values ('x7', '@ROOT@/codex/rollouts/x7.jsonl', @S-400@, @S-300@, 'vscode', '@ROOT@/work/alpha', 'Old idea', 10, 1, null, '0.166.0', 'Old idea', null, 'gpt-test', null, @MS-400@, @MS-300@, null, null, 'codex_desktop', null);
