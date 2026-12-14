-- The one small table Nethos's Cursor reader touches, in a made-up database.
create table composerHeaders (composerId text primary key, workspaceId text, createdAt integer, lastUpdatedAt integer, isArchived integer, isSubagent integer, recency integer, checkpointAt integer, value text, subagentTypeName text);
-- u1: mid-turn (a run it has not finished)
insert into composerHeaders values ('u1', 'w1', @MS-900@, @MS-60@, 0, 0, 0, 0, '{"name":"Tidy the router","subtitle":"Read router.ts, edited routes.ts","workspaceIdentifier":{"uri":{"fsPath":"@ROOT@/work/alpha"}},"trackedGitRepos":[{"repoPath":"@ROOT@/work/alpha","branches":[{"branchName":"old/branch","lastInteractionAt":5},{"branchName":"feature/router","lastInteractionAt":9}]}],"totalLinesAdded":12,"totalLinesRemoved":3,"filesChangedCount":2,"unfinishedRunAt":@MS-60@,"unifiedMode":"agent"}', null);
-- u2: handed back with a question
insert into composerHeaders values ('u2', 'w1', @MS-7200@, @MS-1800@, 0, 0, 0, 0, '{"name":"Choose a date library","workspaceIdentifier":{"uri":{"fsPath":"@ROOT@/work/alpha"}},"trackedGitRepos":[{"repoPath":"@ROOT@/work/alpha","branches":[{"branchName":"feature/dates","lastInteractionAt":3}]}],"unifiedMode":"agent"}', null);
-- u3: holding for an approval, and open right now
insert into composerHeaders values ('u3', 'w1', @MS-600@, @MS-120@, 0, 0, 0, 0, '{"name":"Delete the old assets","workspaceIdentifier":{"uri":{"fsPath":"@ROOT@/work/alpha"}},"trackedGitRepos":[{"repoPath":"@ROOT@/work/alpha","branches":[{"branchName":"chore/assets","lastInteractionAt":3}]}],"hasBlockingPendingActions":true,"unifiedMode":"agent"}', null);
-- u4: finished
insert into composerHeaders values ('u4', 'w1', @MS-20000@, @MS-10800@, 0, 0, 0, 0, '{"name":"Add a footer","workspaceIdentifier":{"uri":{"fsPath":"@ROOT@/work/alpha"}},"trackedGitRepos":[{"repoPath":"@ROOT@/work/alpha","branches":[{"branchName":"feature/footer","lastInteractionAt":3}]}],"unifiedMode":"agent"}', null);
-- u5: a subagent of u1, known only by its repository
insert into composerHeaders values ('u5', 'w1', @MS-800@, @MS-700@, 0, 1, 0, 0, '{"trackedGitRepos":[{"repoPath":"@ROOT@/work/alpha"}],"subagentInfo":{"parentComposerId":"u1"}}', 'explore');
-- u6: a draft, and u7: archived; neither is listed
insert into composerHeaders values ('u6', 'w1', @MS-800@, @MS-700@, 0, 0, 0, 0, '{"name":"Half-typed","isDraft":true,"workspaceIdentifier":{"uri":{"fsPath":"@ROOT@/work/alpha"}}}', null);
insert into composerHeaders values ('u7', 'w1', @MS-800@, @MS-700@, 1, 0, 0, 0, '{"name":"Archived","workspaceIdentifier":{"uri":{"fsPath":"@ROOT@/work/alpha"}}}', null);
-- u8: abandoned weeks ago with its "pending action" flag still set
insert into composerHeaders values ('u8', 'w1', @MS-1900000@, @MS-1728000@, 0, 0, 0, 0, '{"name":"Abandoned approval","workspaceIdentifier":{"uri":{"fsPath":"@ROOT@/work/alpha"}},"hasBlockingPendingActions":true}', null);
