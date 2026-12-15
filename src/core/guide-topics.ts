// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

export const GUIDE_TOPICS = {
  usage: { title: 'Check subscription usage', action: 'Show Sources', hint: 'Expand Sources in the sidebar and select the balance under Claude or Codex to see its observation and reset times.', words: 'usage allowance quota quotas balance weekly limit limits subscription subscriptions reset capacity', anchor: 'usage' },
  notifications: { title: 'Manage notifications', action: 'Show notification bell', hint: 'Select the bell to open Notifications. Choose an item to see its destination or open Notification preferences to adjust delivery.', words: 'notification notifications alert alerts bell popups unread', anchor: 'notifications' },
  projects: { title: 'Group sessions in a project', action: 'Show Projects', hint: 'Choose + New, name the project, and select its folders. Chats from those folders appear together.', words: 'project projects organize group combine map repository repo folder setup', anchor: 'projects' },
  chats: { title: 'Find and reply to a chat', action: 'Show Chats', hint: 'Select a conversation under Needs you. Start a turn, leave a message for check-in, or open the indicated destination to reply there.', words: 'chats chat thread threads session sessions reply send queue messages terminal claude codex cursor', anchor: 'chats' },
  ask: { title: 'Ask about your work', action: 'Show Ask', hint: 'Enter a question, choose the provider in the composer, then press Ask. Quick uses the digest. Deep can inspect additional sources.', words: 'ask question model reasoning context gpt answer summary memory notes recall', anchor: 'ask' },
  widgets: { title: 'Create a dashboard widget', action: 'Show widget builder', hint: 'Choose Ask for a widget on Overview. Describe a chart or interactive view, preview it and save. Expand the card and choose Chat to ask about the data or preview a new view. Use Edit → Appearance & interaction to adjust color and glass. Removed widgets can be restored from the builder.', words: 'widget widgets chart graph dashboard table share import pin redesign', anchor: 'widgets' },
  coordinate: { title: 'Coordinate parallel work', action: 'Show Coordinate', hint: 'In Threads, check the reason for a priority. In Project loop, choose Set up with me for a review workflow or Intelligent integration to check two finished branches.', words: 'coordinate loop agent harness handoff workflow automation waiting dependencies decision reviewer clarification intelligent integration auto-integrate', anchor: 'coord' },
  plan: { title: 'Track an epic or release', action: 'Show Plan', hint: 'Open Plan → Merge order to rehearse branches, or choose Trackers to set the scope for Features and Forecast.', words: 'plan jira linear estimate forecast tracker ticket tickets epic epics release story stories merge order mr gitlab landing', anchor: 'plan' },
  inbox: { title: 'Review project messages', action: 'Show Inbox', hint: 'Choose a source or select a message. Track it, read available replies or draft text to copy. Manage sources changes what you follow.', words: 'inbox mail email triage messages slack summarize auto drafts reply tracking', anchor: 'inbox' },
  work: { title: 'Inspect a branch', action: 'Show Work', hint: 'Open a branch in Work to see its sessions, changes and review evidence.', words: 'work branch branches commit merge collision git worktree', anchor: 'work' },
  home: { title: 'See work across projects', action: 'Show Home', hint: 'Choose Home to see Needs you and Projects. Customize lets you add sections or explore the sample workspace.', words: 'home portfolio summary capabilities introduction dashboard', anchor: 'home' },
  overview: { title: 'Read a project overview', action: 'Show Overview', hint: 'Open a project and select Overview to see its current work, signals and saved widgets.', words: 'overview dashboard progress project status summary', anchor: 'overview' },
  health: { title: 'Check the base branch', action: 'Show Health', hint: 'Open Health in a Git project to inspect its base branch, recent landings and available pipeline evidence.', words: 'health pipeline pipelines base ci failing reverts', anchor: 'health' },
  settings: { title: 'Adjust desktop settings', action: 'Show Settings', hint: 'Choose Settings beside Rescan to change appearance, scanning and agent preferences.', words: 'settings preferences theme dark appearance scan scanning provider key configure', anchor: 'settings' },
  tools: { title: 'Connect your tools', action: 'Show connected tools', hint: 'Select a project under Show for. Check again finds available connections. Preview a read before saving a view.', words: 'connected tools tools hub connectors mcp gmail slack integration add connection read permissions', anchor: 'tools' },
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
