// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { MergeAdvice, ReviewContext } from '../../../src/core/record/merge-review';
import { coversPair } from '../../../src/core/record/review-scope';

/** A useful finding about one file never approves the rest of the pair. */
export function reviewAssessment(facts:ReviewContext, advice:MergeAdvice, selected:string) {
  const files=advice.files;
  const decisions=files.filter(f=>f.kind==='decide' || f.kind==='verify-inputs');
  const here=files.findIndex(f=>f.path===selected);
  const nextDecision=files.slice(here+1).find(f=>decisions.includes(f));
  const compatible=files.filter(f=>f.kind==='combine').length;
  const adjustments=files.filter(f=>f.kind==='adapt').length;
  const missing=files.length-compatible-adjustments-decisions.length;
  const tally=[
    compatible && compatible+' compatible',
    adjustments && adjustments+(adjustments===1?' needs edits':' need edits'),
    decisions.length && decisions.length+(decisions.length===1?' decision':' decisions'),
    missing && missing+' inconclusive',
  ].filter(Boolean).join(' · ');
  const limited=!coversPair(facts) || files.length!==facts.conflictCount ||
    files.some((file,i)=>file.path!==facts.files[i]?.path);
  const canTest=!limited && !missing && !decisions.length && (advice.kind==='combine' || advice.kind==='adapt');
  const pairNote=limited ? 'Full comparison inconclusive'
    : advice.kind==='unknown' ? 'Branch compatibility uncertain'
    : advice.kind==='decide' && !decisions.length ? 'Branch decision needed'
    : advice.kind==='adapt' && !adjustments ? 'Branches need an adjustment' : '';
  const summary=[files.length>1 ? tally : '',pairNote].filter(Boolean).join(' · ');
  return {nextDecision,summary,limited,canTest};
}
