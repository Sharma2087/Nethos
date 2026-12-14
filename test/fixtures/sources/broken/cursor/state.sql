-- The folder and repository moved inside the JSON: rows are listed, none has a folder.
create table composerHeaders (composerId text primary key, workspaceId text, createdAt integer, lastUpdatedAt integer, isArchived integer, isSubagent integer, recency integer, checkpointAt integer, value text, subagentTypeName text);
insert into composerHeaders values ('v1', 'w1', @MS-900@, @MS-60@, 0, 0, 0, 0, '{"name":"Moved fields","workspace":{"folder":"@ROOT@/work/alpha"},"git":{"branch":"feature/x"}}', null);
insert into composerHeaders values ('v2', 'w1', @MS-900@, @MS-90@, 0, 0, 0, 0, '{"name":"Moved fields too","workspace":{"folder":"@ROOT@/work/alpha"}}', null);
