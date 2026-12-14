// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { MEETING_NOTE_LIMITS, type LoopReference, type MeetingNoteDraft } from './preview';

export function meetingNoteDrafts(references: LoopReference[]): MeetingNoteDraft[] {
  return references.filter(ref => ref.note).map(ref => ({ id: ref.id, title: ref.label, text: ref.detail ?? '' }));
}

function meetingNoteText(value: unknown, limit: number, name: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit)
    throw new Error(`Enter a meeting note ${name} between 1 and ${limit} characters.`);
  return value.trim();
}

/** Pin the engineer's text in the same revision as the rest of this workflow. */
export function pinMeetingNotes(draft: MeetingNoteDraft[] | undefined, previous: LoopReference[], now: number, newId: () => string): LoopReference[] {
  if (draft === undefined) return previous;
  if (!Array.isArray(draft) || draft.length > MEETING_NOTE_LIMITS.count)
    throw new Error(`Keep up to ${MEETING_NOTE_LIMITS.count} meeting notes in this workflow.`);
  const seen = new Set<string>();
  return draft.map(entry => {
    if (!entry || typeof entry !== 'object') throw new Error('Choose a valid meeting note.');
    const label = meetingNoteText(entry.title, MEETING_NOTE_LIMITS.title, 'title');
    const detail = meetingNoteText(entry.text, MEETING_NOTE_LIMITS.text, 'body');
    let prior: LoopReference | undefined;
    if (entry.id !== undefined) {
      prior = previous.find(ref => ref.id === entry.id);
      if (!prior?.note || seen.has(prior.id)) throw new Error('Choose each meeting note once from this project’s workflow.');
      seen.add(prior.id);
      if (prior.label === label && prior.detail === detail) return prior;
    }
    const version = (prior?.note?.version ?? 0) + 1;
    return {
      id: prior?.id ?? newId(),
      label,
      detail,
      source: 'Meeting note',
      revision: 'v' + version,
      note: { version, createdAt: prior?.note?.createdAt ?? now, updatedAt: now },
    };
  });
}
