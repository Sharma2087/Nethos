// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

export const GUIDE_TOPICS = {
  usage: { title: 'Check subscription usage', action: 'Show Sources', hint: 'Expand Sources. Select a Claude or Codex balance to check when it was last read and when the allowance resets.', words: 'usage allowance quota quotas balance weekly limit limits subscription subscriptions reset capacity', anchor: 'usage' },
  notifications: { title: 'Manage notifications', action: 'Show notification bell', hint: 'Choose a waiting item to see its thread. Open Notification preferences to turn off pop-ups without losing the list.', words: 'notification notifications alert alerts bell popups unread', anchor: 'notifications' },
  projects: { title: 'Group sessions in a project', action: 'Show Projects', hint: 'Choose + New beside Projects to group folders. In an existing project, choose Threads → Add threads to move individual conversations.', words: 'project projects organize group combine map repository repo folder setup checkout checkouts sidebar folded assign move', anchor: 'projects' },
  chats: { title: 'Find and reply to a thread', action: 'Show Threads', hint: 'Choose Needs you and check Context for dependencies. More actions lets you prioritize or set aside a question.', words: 'chats chat thread threads session sessions reply send queue messages terminal claude codex cursor subthread subthreads parent lane keep paused focus fullscreen compact priority prioritize aside', anchor: 'chats' },
  ask: { title: 'Ask about your work', action: 'Show Ask', hint: 'Check the branch and provider. Choose Quick for a digest or Deep to inspect more evidence before you ask.', words: 'ask question model reasoning context gpt answer summary memory notes recall', anchor: 'ask' },
  widgets: { title: 'Build a dashboard or HTML app', action: 'Show widget builder', hint: 'Choose Ask for a widget. Describe the data and what you want to click or search. Check Source data in the preview before saving.', words: 'widget widgets chart charts graph dashboard dashboards table share import pin redesign html canvas csv', anchor: 'widgets' },
  coordinate: { title: 'Coordinate parallel work', action: 'Show Coordinate', hint: 'In Project loops, select a run for Activity or choose New loop. Review the selected threads and deadline before starting.', words: 'coordinate loop agent harness handoff workflow automation waiting dependencies decision reviewer clarification agents decisions rules workstreams', anchor: 'coord' },
  plan: { title: 'Track a sprint or release', action: 'Show Plan', hint: 'Open Sprint to see which issue blocks the rollout. To set up tracking, choose Trackers → Add source.', words: 'plan jira linear estimate forecast tracker ticket tickets epic epics release story stories merge order intelligent integration auto-integrate mr gitlab landing sprint sprints blockers blocked assignee points', anchor: 'plan' },
  inbox: { title: 'Review project messages', action: 'Show Inbox', hint: 'Open a message to check the source and date. Use Track for a follow-up or Manage sources to change the filter.', words: 'inbox mail email triage messages slack summarize auto drafts reply tracking', anchor: 'inbox' },
  work: { title: 'Inspect a branch', action: 'Show Branches', hint: 'Check the local target, then open a branch. Compare the patch with the request in the linked conversation.', words: 'work branch branches commit merge collision git worktree cleanup inclusion', anchor: 'work' },
  home: { title: 'Resume work across projects', action: 'Show Home', hint: 'Choose Waiting on you for open requests. Open Loops to watch threads or check the previous run’s Activity.', words: 'home portfolio summary capabilities introduction dashboard loops overnight', anchor: 'home' },
  overview: { title: 'Read a project overview', action: 'Show Overview', hint: 'Choose Waiting for you to narrow the list. Expand a row to inspect its subthreads or select the title to open the conversation.', words: 'overview dashboard progress project status summary', anchor: 'overview' },
  health: { title: 'Check the base and branch risks', action: 'Show Health', hint: 'Choose View history to check the target. Under Branch risks, expand a file count to compare the two named branches.', words: 'health pipeline pipelines base ci failing reverts conflicts', anchor: 'health' },
  settings: { title: 'Adjust desktop settings', action: 'Show Settings', hint: 'Open Settings at the bottom of the sidebar to change which sessions appear and how often Nethos checks for updates.', words: 'settings preferences theme dark appearance scan scanning provider key configure', anchor: 'settings' },
  tools: { title: 'Use an existing connection', action: 'Show connected tools', hint: 'Choose a project under Show for. Use Check again after signing in. Check the account and preview the data before saving a source.', words: 'connected tools tools hub connectors mcp gmail slack integration add connection read permissions outlook services discovery accounts', anchor: 'tools' },
} as const;
export type GuideTopic = keyof typeof GUIDE_TOPICS;
export const topicIds = Object.keys(GUIDE_TOPICS) as GuideTopic[];
export const isGuideTopic = (id: unknown): id is GuideTopic => typeof id === 'string' && Object.hasOwn(GUIDE_TOPICS, id);
export function findGuideTopics(question: string, screen: string): GuideTopic[] {
  const words = question.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const workflowGraph = /\b(?:workflow|coding|agent) (?:graph|map)s?\b|\b(?:graph|map) of (?:my |the )?(?:agents|threads|sessions)\b/i.test(question);
  const ranked = topicIds.map(id => {
    const keys = GUIDE_TOPICS[id].words.split(' ');
    return { id, score: words.reduce((n, word) => n + Number(keys.includes(word)), id === 'coordinate' && workflowGraph ? 3 : 0) };
  }).filter(row => row.score > 0).sort((a,b) => b.score - a.score);
  if (question.trim()) return ranked.slice(0,3).map(r => r.id);
  const current = topicIds.find(id => GUIDE_TOPICS[id].anchor === screen);
  return [...new Set<GuideTopic>([current ?? 'projects','chats','widgets'])].slice(0,3);
}
