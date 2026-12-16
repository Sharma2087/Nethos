// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { commitStatus } from '../../src/core/commit-status';
import type { FeatureView, Project } from './api';

function note(input?: string) {
  const text = input?.trim();
  if (!text || /^(?:none|n\/a|nothing|—|-)[.!]?$/i.test(text)) return;
  return text;
}

/** Keep written recommendations separate from current, verifiable repository facts. */
export function featureStatus(f: FeatureView, project: Project) {
  const refs = new Map(project.branches.map(b=>[b.name,b]));
  const names = [...new Set([...f.branches, ...(f.includedBranches ?? [])])];
  const branches = names.map(name=>{
    const branch = refs.get(name);
    return {name, branch, status:branch && commitStatus(project,branch)};
  });
  const included = branches.length > 0 && branches.every(x=>x.status?.included);
  const dirty = branches.some(x=>x.status?.dirty);
  const active = note(f.resume?.active)?.replace(/^none\s+[—–-]\s+/i,'');
  const next = note(f.resume?.next);
  const blockers = note(f.resume?.blockers);
  const mergeNote = next && /\b(?:merge|land|integrate)\b/i.test(next);
  const savedNext = included && mergeNote ? next : undefined;
  const savedBlockers = blockers && /^none\b/i.test(blockers) ? blockers : undefined;
  const review = dirty && included ? 'Review local edits before cleanup.'
    : savedNext ? 'The ledger mentions a merge. Confirm whether it refers to another branch.'
    : mergeNote && !branches.length ? 'No linked branch to verify the merge.' : undefined;
  return { active, next:savedNext ? undefined : next, savedNext, blockers:savedBlockers ? undefined : blockers, savedBlockers, branches, review };
}
