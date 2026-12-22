// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { DeskView } from '../../../src/core/integration/desk';
import { connectionLabels as labels } from '../../../src/core/repository-choice';

export type CiSource = DeskView['sources'][number];

/** One explicit read, always through the project connection shown on the button. */
export function CombinedCiAction({ source, branch, disabled, onCheck }: {
  source: CiSource;
  branch?: string;
  disabled: boolean;
  onCheck: () => void;
}) {
  if (source.via === 'local') return <small>Local only. Enable CI in Connected tools.</small>;
  if (source.setup) return <small>Choose a source with pipeline access in Connected tools.</small>;
  if (!branch && source.via !== 'direct')
    return <small>{labels[source.via]} needs a named branch to check CI.</small>;
  const detail = source.via === 'direct'
    ? 'Read runs for this commit'
    : (source.via === 'claude' ? 'Start one Claude read' : 'Read runs with Codex') + ' for ' + branch;
  return <button type="button" className="btn small" disabled={disabled} onClick={onCheck}
    title={detail + ' · ' + source.repository}>
    Check combined CI · {labels[source.via]}{source.pushOnly && ' · Push runs only'}
  </button>;
}
