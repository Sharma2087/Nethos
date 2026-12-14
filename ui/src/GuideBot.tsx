// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import './guide-bot.css';

/** Both poses share the same helmet, visor, and eyes. The surrounding status supplies the label. */
export function GuideBot({ working = false }: { working?: boolean }) {
  return <span className={working ? 'guide-orb orb-working' : 'guide-orb'} aria-hidden="true">
    {!working && <span className="orb-seeds"><i /><i /><i /></span>}
    <span className="orb-surface">
      <span className="orb-visor"><span className="orb-gaze"><i /><i /></span></span>
    </span>
    {working && <span className="orb-laptop"><i /></span>}
  </span>;
}
