// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { DesignJob } from '../../../src/core/widgets/drafts';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { projectWidgetPages, type ProjectWidgetPage } from '../../../src/core/widgets/placement';
import { api, type Project, type WidgetResult } from '../api';
import { Icon } from '../icons';
import { WidgetCard } from './WidgetCard';
import { type WidgetNav } from './Widget';
import { WidgetMaker } from './WidgetMaker';
import { useWidgets } from './useWidgets';
import { ProjectWidgetLayout, visiblePage } from './ProjectWidgetLayout';
import './project-widgets.css';

const WidgetState = createContext<ReturnType<typeof useWidgets> | undefined>(undefined);
type Scope = { id: string; notify: (message: string) => void; children: ReactNode };

/** A single subscription for all the pages of this project, including a retained Overview. */
function WidgetSubscription({ id, notify, children }: Scope) {
  const state = useWidgets(id, notify);
  return <WidgetState.Provider value={state}>{children}</WidgetState.Provider>;
}

export function ProjectWidgetScope({ active, ...scope }: Scope & { active: boolean }) {
  return active ? <WidgetSubscription key={scope.id} {...scope} /> : <>{scope.children}</>;
}

/** A project's own widgets. Home retains its separate layout and its existing widget list. */
export function ProjectWidgets({ project, page, nav, notify, startAsk, clearStartAsk, previewJob, clearPreview }: {
  project: Project; page: ProjectWidgetPage; nav: WidgetNav; notify: (m: string) => void;
  startAsk?: string; clearStartAsk?: () => void; previewJob?: DesignJob; clearPreview?: () => void;
}) {
  const { wv, restoredId, setRestoredId, loadError, shown, setShown, asTable, setAsTable, refreshing, loadWidgets, refreshWidget } = useContext(WidgetState)!;
  const [arranging, setArranging] = useState(false);
  const repo = !!project.commonDir;
  const overview = page === 'overview';
  const foldKey = 'nethos-project-widgets-folded:' + project.id + (overview ? '' : ':' + page);
  const [maker, setMaker] = useState<{ result?: WidgetResult; ask?: string; importUpdate?: boolean; job?:DesignJob }>();
  useEffect(() => {if (previewJob && wv) {setMaker({job:previewJob,result:wv.widgets.find(w => w.spec.id === previewJob.expected?.id)});clearPreview?.();}},[previewJob,wv]);
  const [folded, setFolded] = useState(() => {
    try { return localStorage.getItem(foldKey) === 'yes'; } catch { return false; }
  });
  useEffect(() => {
    if (!startAsk) return;
    setMaker({ ask: startAsk });
    clearStartAsk?.();
  }, [startAsk, clearStartAsk]);
  const fold = (next: boolean) => {
    setFolded(next);
    try { localStorage.setItem(foldKey, next ? 'yes' : 'no'); } catch { /* remembering the fold is optional */ }
  };
  const saved = (r: WidgetResult, isNew: boolean, destination = page) => {
    setShown((prev) => ({ ...prev, [r.spec.id]: r }));
    if (destination === page && isNew) fold(false);
    notify(isNew ? 'Added to ' + projectWidgetPages[destination] + '.' : 'Widget saved on ' + projectWidgetPages[destination] + '.');
  };
  const all = wv?.widgets ?? [];
  const placement = (id: string) => wv?.placement?.[id] ?? 'overview';
  const widgets = all.filter(w => visiblePage(placement(w.spec.id), repo) === page);
  const arrange = all.length > 0 && <button className="btn ghost small" aria-haspopup="dialog" onClick={() => setArranging(true)}>
    <Icon name="sliders" size={14}/>{widgets.length ? 'Arrange' : 'Arrange widgets'}
  </button>;
  const create = <button data-guide="widgets" className="btn small tonal ask-widget"
    onClick={() => setMaker({})}><Icon name="layers" size={15} /> Ask for a widget</button>;
  return (
    <>
      {loadError && <div className="muted" role="status">{loadError} <button className="link-quiet" onClick={() => loadWidgets()}>Try again</button></div>}
      {widgets.length ? (
        <section className={overview ? undefined : 'pw-page'} aria-label="Project widgets">
          <div className="section-title with-control pw-actions">
            <button className="link-quiet" onClick={() => fold(!folded)} aria-expanded={!folded} aria-label={folded ? 'Show project widgets' : 'Fold project widgets'}>{folded ? '▸' : '▾'} Widgets</button>
            <span className="hint">this project only</span>
            <span className="spacer" />
            {arrange}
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
      ) : overview && <div className="overview-add-widget">{arrange}{create}</div>}
      {arranging && <ProjectWidgetLayout project={project.name} repo={repo}
        initial={all.map(({ spec }) => ({ id: spec.id, page: placement(spec.id) }))}
        titles={new Map(all.map(({ spec }) => [spec.id, spec.title]))}
        close={() => setArranging(false)}
        save={async (next, expected) => {
          await api.widgetArrange(project.id, next, expected);
          if (next.some(row => row.page === page)) fold(false);
          notify('Widget layout saved.');
        }} />}
      {maker && wv && <WidgetMaker key={maker.job?.id} start={maker} metrics={wv.metrics} refresh={wv.refresh}
        projects={[{ id: project.id, name: project.name }]} place={{ id: project.id, name: project.name }}
        page={maker.result ? placement(maker.result.spec.id) : page} canUseRepo={repo}
        close={() => setMaker(undefined)} saved={saved} library={wv.removed}
        libraryChanged={id => { if (id) { fold(false); setRestoredId(id); } void loadWidgets(id); }} notify={notify} />}
    </>
  );
}
