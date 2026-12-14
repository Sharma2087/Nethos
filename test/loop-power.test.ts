// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LoopPower } from '../src/server/loop-power';

test('overlapping previews share one idle assertion and respect independent deadlines across wake', t => {
  let now = 1000;
  let next = 0;
  const live = new Set<number>();
  const changes: string[] = [];
  const power = new LoopPower({
    start(type) { assert.equal(type,'prevent-app-suspension'); live.add(next); return next++; },
    stop(id) { assert.ok(live.delete(id)); },
    isStarted(id) { return live.has(id); }
  }, id => changes.push(id), () => now);
  t.after(() => power.close());
  const a = {project:'a', preview:true, keepAwake:true, until:1200};
  const b = {...a, project:'b', until:1400};
  power.restore([a,b,{...a, project:'old-client', keepAwake:undefined}]);
  assert.equal(power.status('old-client'),'off');
  assert.equal(power.status('a'),'active');
  assert.equal(next,1);
  now = 1250;
  power.refresh();
  assert.equal(power.status('a'),'off');
  assert.equal(power.status('b'),'active');
  live.clear(); // A lost assertion can be replaced on wake.
  power.refresh();
  assert.deepEqual([...live],[1]);
  now = 1400;
  power.refresh();
  assert.equal(live.size,0);
  assert.equal(changes.at(-1),'b');
  power.restore([a,b]); assert.equal(live.size,0);
  power.update({...a, until:undefined}); assert.equal(live.size,1);
  power.update({...a, preview:false}); assert.equal(live.size,0);
  power.update({...b, until:undefined});
  power.close();
  power.restore([a]); assert.equal(live.size,0);
});

test('reports native acquisition failure and recovers without a new approval or goal edit', t => {
  let denied = true, held = false;
  const power = new LoopPower({
    start() { if (denied) throw Error('Unavailable'); held = true; return 0; },
    isStarted() { return held; }, stop() { held = false; }
  });
  t.after(() => power.close());
  const policy = {project:'sample',preview:true,keepAwake:true};
  power.update(policy); assert.equal(power.status('sample'),'unavailable');
  denied = false;
  power.refresh(); assert.equal(power.status('sample'),'active');
  power.restore([]); assert.equal(held,false);
  const web = new LoopPower(); web.update(policy); assert.equal(web.status('sample'),'desktop-required');
});
