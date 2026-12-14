// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { DesignJob } from '../../../src/core/widgets/drafts';
import { useEffect, useState } from 'react';
import type { Project, WidgetResult } from '../api';
import { Icon } from '../icons';
import { WidgetCard } from './WidgetCard';
import { type WidgetNav } from './Widget';
import { WidgetMaker } from './WidgetMaker';
import { useWidgets } from './useWidgets';

/** A project's own widgets. Home retains its separate layout and its existing widget list. */
export function ProjectWidgets({ project, nav, notify, startAsk, clearStartAsk, previewJob, clearPreview }: { project: Project; nav: WidgetNav; notify: (m: string) => void; startAsk?: string; clearStartAsk?: () => void; previewJob?:DesignJob; clearPreview?:()=>void }) {
  const { wv, restoredId, setRestoredId, loadError, shown, setShown, asTable, setAsTable, refreshing, loadWidgets, refreshWidget } = useWidgets(project.id, notify);
  const [maker, setMaker] = useState<{ result?: WidgetResult; ask?: string; importUpdate?: boolean; job?:DesignJob }>();
  useEffect(() => {if (previewJob && wv) {setMaker({job:previewJob,result:wv.widgets.find(w => w.spec.id === previewJob.expected?.id)});clearPreview?.();}},[previewJob,wv]);
  const [folded, setFolded] = useState(() => {
    try { return localStorage.getItem(`nethos-project-widgets-folded:${project.id}`) === 'yes'; } catch { return false; }
  });
  useEffect(() => {
    if (!startAsk) return;
    setMaker({ ask: startAsk });
    clearStartAsk?.();
  }, [startAsk, clearStartAsk]);
  const fold = () => {
    const next = !folded;
    setFolded(next);
    try { localStorage.setItem(`nethos-project-widgets-folded:${project.id}`, next ? 'yes' : 'no'); } catch { /* remembering the fold is optional */ }
  };
  const saved = (r: WidgetResult, isNew: boolean) => {
    setShown((prev) => ({ ...prev, [r.spec.id]: r }));
    loadWidgets(r.spec.id);
    notify(isNew ? 'Added to Overview.' : 'Widget saved.');
  };
  const widgets = wv?.widgets ?? [];
  const create = <button data-guide="widgets" className="btn small tonal ask-widget"
    onClick={() => setMaker({})}><Icon name="layers" size={15} /> Ask for a widget</button>;
  return (
    <>
      {loadError && <div className="muted" role="status">{loadError} <button className="link-quiet" onClick={() => loadWidgets()}>Try again</button></div>}
      {widgets.length ? (
        <section aria-label="Project widgets">
          <div className="section-title with-control">
            <button className="link-quiet" onClick={fold} aria-expanded={!folded} aria-label={folded ? 'Show project widgets' : 'Fold project widgets'}>{folded ? '▸' : '▾'} Widgets</button>
            <span className="hint">this project only</span>
            <span className="spacer" />
            {create}
          </div>
          {!folded && <div className="pw-grid">
            {widgets.map((entry) => {
              const r = shown[entry.spec.id] ?? entry;
              const cols = r.spec.cols ?? (r.data?.kind === 'stat' ? 3 : r.spec.kind === 'brief' ? 6 : wv?.metrics.find((m) => m.id === r.spec.metric)?.defaults.cols ?? 6);
              return <article data-snapshot-root="" className="pw-card" key={r.spec.id} style={{ gridColumn: `span ${cols}` }}>
                  <WidgetCard onReveal={restoredId === r.spec.id ? () => setRestoredId(undefined) : undefined} nav={nav} r={r} scope={project.name} asTable={asTable[r.spec.id]} refreshing={refreshing === r.spec.id} toggleTable={() => setAsTable((prev) => ({ ...prev, [r.spec.id]: !prev[r.spec.id] }))} refresh={() => refreshWidget(r)} edit={() => setMaker({ result: r })} importUpdate={() => setMaker({ result: r, importUpdate: true })} notify={notify} />
              </article>;
            })}
          </div>}
        </section>
      ) : <div className="section-title with-control">
        Widgets <span className="hint">Pin a chart, list or brief for this project</span>
        <span className="spacer" />
        {create}
      </div>}
      {maker && wv && <WidgetMaker key={maker.job?.id} start={maker} metrics={wv.metrics} refresh={wv.refresh} projects={[{ id: project.id, name: project.name }]} place={{ id: project.id, name: project.name }} close={() => setMaker(undefined)} saved={saved} library={wv.removed} libraryChanged={id => { if (id) { setFolded(false); setRestoredId(id); } void loadWidgets(id); }} notify={notify} />}
    </>
  );
}
