// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

/** A local navigation target attached to the same digest the model read. */
export interface HomeThreadSource {
  ref: string;
  projectId: string;
  threadId: string;
  title: string;
  project: string;
}

export const HOME_ANSWER_STYLE = `For a triage question, lead with the decisions that need the person, one short item per decision. Give its project, what is being asked, and how long it has waited when known. Use the supplied Markdown thread link when mentioning that item. Keep scheduling policy out unless asked or directly preventing the requested action. Put optional risks and wider context under a separate heading "## More project context" only when useful. For other questions, answer them directly. Never invent a thread link.`;
