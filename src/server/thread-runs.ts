// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import path from 'node:path';
import { widgetText } from '../core/widgets/designer';
import { git } from '../core/util';
import type { Engine } from '../core/engine';
import type { Coordinator } from '../core/coord';
import type { Snapshot } from '../core/types';
import type { LoopBoard } from '../core/loops/board';
import { readings } from '../core/loops/run-policy';
import { LoopRuns } from '../core/loops/runs';
import { LoopResources } from '../core/loops/resources';
import { LoopPower, type IdleSleepBlocker } from './loop-power';

type Dispatch = <T>(thread:string, operation:(check:(snapshot:Snapshot)=>void)=>Promise<T>)=>Promise<T>;

/** No agent or record endpoint has access to the run controls. Delivery takes
 * the same edit lock and fresh rescan as a reply typed into the desktop window. */
export function threadRuns(dir:string, engine:Engine, coord:Coordinator, board:LoopBoard,
    dispatch:Dispatch, blocker?:IdleSleepBlocker) {
  const power = new LoopPower(blocker);
  const tests = new LoopResources();
  const current = () => {
    const snap=engine.snapshot;
    if (!snap) return [];
    const views=coord.threadsEverywhere();
    return snap.projects.flatMap(p=>readings(snap,p.id,views.get(p.id) ?? [],Date.now()));
  };
  const runs = new LoopRuns(path.join(dir,'thread-runs.json'), {
    board, tests, current, now:Date.now, sending:()=>coord.settings.send,
    power:r=>{
      power.update({project:r.id,preview:r.state==='running',keepAwake:r.draft.keepAwake,until:r.until});
      return power.status(r.id)==='active';
    },
    ask:(reviewer,system,packet,signal)=>{
      const provider = reviewer === 'claude' ? 'claude-cli' : 'codex-cli';
      const agent=engine.settings.agent;
      return widgetText(provider===agent.provider?agent:{...agent,provider,model:'',effort:''},system,packet,
        'Check this single question. Return the requested JSON only.',signal,false,'workflow decision');
    },
    deliver:async(o,answer,guard)=>{
      const thread=o.member.id;
      guard();
      const detail=await coord.thread(thread);
      const item=detail.item;
      if (!item || item.status!=='open' || item.kind!=='asked' || item.question.trim()!==o.member.question ||
          detail.deliver.queued.some(m=>m.status==='queued') || detail.session.projectId!==o.member.project)
        throw Error('The waiting question changed.');
      const [rev,branch,tracked]=await Promise.all([
        git(o.cwd,['rev-parse','--verify','HEAD^{commit}'],3000),
        git(o.cwd,['symbolic-ref','--quiet','HEAD'],3000),
        git(o.cwd,['diff','--quiet','--no-ext-diff','HEAD','--'],5000),
      ]);
      if (rev.code!==0 || rev.stdout.trim()!==o.head || branch.code!==0 ||
          branch.stdout.trim()!=='refs/heads/'+o.member.branch || tracked.code!==0)
        throw Error('The checkout or tracked files changed.');
      const baseline=engine.snapshot && coord.editingQuestion(engine.snapshot,thread);
      if (!baseline) throw Error('Check the recipient.');
      return dispatch<'requested'|'queued'>(thread,async check=>{
        const verify=(snap:Snapshot)=>{
          guard();
          if (coord.editingQuestion(snap,thread)!==baseline) throw Error('The pending request changed.');
          check(snap);
        };
        if (detail.deliver.codexQueue) {
          await coord.queueCodex(thread,detail.deliver.codexQueue,answer,verify);
          return 'queued';
        }
        if (!detail.deliver.send.ok) throw Error('The thread is unavailable.');
        await coord.send(o.member.project,item.id,answer,{},verify,'Loop continuation');
        return 'requested';
      });
    },
  });

  const tick = () => {
    try { runs.tick(); }
    catch { console.error('[nethos] Thread loop observation failed. Check the local history.'); }
  };
  // Defer until the coordinator has published the observed views.
  let pending=false;
  const observed=()=>{
    if (!runs.running || pending) return;
    pending=true;
    setImmediate(()=>{ pending=false; tick(); });
  };
  coord.on('observed',observed);
  const interval=setInterval(()=>{
    tick();
    if (runs.running && (!engine.snapshot || Date.now()-engine.snapshot.generatedAt>=60_000))
      void engine.refresh().catch(()=>{});
  },15_000);
  interval.unref();
  return {
    runs,
    close:()=>{
      clearInterval(interval);
      coord.off('observed',observed);
      try { runs.close(); } finally { power.close(); }
      return tests.idle();
    },
  };
}
