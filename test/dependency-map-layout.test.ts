// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dependencyTopology, layoutDependencyMap } from '../ui/src/dependencyMapLayout';

const make = (rows: Record<string, string[]>) => Object.entries(rows).map(([id,depends]) => ({id,depends}));

test('seven mutually dependent features retain sixteen relationships and a real example', () => {
  const nodes = make({a:['g','c','b'],b:['a','d','f'],c:['b','e'],d:['c','f'],e:['d','g'],f:['e','a'],g:['f','b']});
  const topology = dependencyTopology(nodes);
  assert.equal(topology.links.length,16);
  assert.equal(topology.clusters.length,1);
  const group = topology.clusters[0];
  assert.deepEqual(group.members,nodes.map(n=>n.id));
  assert.equal(group.internal.length,16);
  assert.ok(group.example.length >= 3);
  assert.equal(group.example[0],group.example.at(-1));
  for (let i=1;i<group.example.length;i++) assert.ok(topology.links.some(e=>e.from === group.example[i-1] && e.to === group.example[i]));
  const wide = layoutDependencyMap(topology,1440);
  assert.equal(new Set([...wide.cards.values()].map(p=>p.y)).size,2);
  assert.equal(new Set([...wide.cards.values()].map(p=>p.x)).size,4);
  assert.equal(wide.edges.length,0);
  const phone = layoutDependencyMap(topology,360);
  assert.ok(phone.width <= 360);
  assert.equal(new Set([...phone.cards.values()].map(p=>p.x)).size,1);
});

test('upstream, loop members, downstream and an unrelated chain remain distinct', () => {
  const topo=dependencyTopology(make({a:['root','c'],b:['a'],c:['b'],d:['a','b'],e:['d'],root:[],x:[],y:['x','absent','x']}));
  assert.deepEqual(topo.owner.get('a')?.example,['c','a','b','c']);
  assert.equal(topo.owner.get('d')?.cyclic,false);
  assert.equal(topo.owner.get('e')?.afterCycle,true);
  assert.equal(topo.owner.get('root')?.afterCycle,false);
  assert.equal(topo.owner.get('y')?.afterCycle,false);
  const layout = layoutDependencyMap(topo,1100);
  assert.equal(layout.edges.length,4);
  assert.ok(layout.cards.get('d')!.x > layout.cards.get('a')!.x);
  assert.equal(topo.links.length,8);
});

test('separate loops and self-links keep their own evidence', () => {
  const topo = dependencyTopology(make({ a:['b'],b:['a'],x:['x','a'],y:['x'] }));
  assert.equal(topo.clusters.filter(g=>g.cyclic).length,2);
  assert.deepEqual(topo.owner.get('x')?.example,['x','x']);
  assert.equal(topo.owner.get('x')?.afterCycle,true);
  assert.equal(topo.owner.get('y')?.cyclic,false);
});

test('acyclic stages preserve direction and wide independent layers wrap without phantom links', () => {
  const topo=dependencyTopology(make({a:[],b:['a'],c:['a'],d:['c','b']}));
  assert.deepEqual(topo.clusters.map(g=>topo.levels.get(g.id)),[1,2,2,3]);
  assert.equal(layoutDependencyMap(topo,860).edges.length,4);
  const independent=layoutDependencyMap(dependencyTopology(make({a:[],b:[],c:[],d:[]})),960);
  assert.equal(new Set([...independent.cards.values()].map(p=>p.y)).size,1);
  assert.equal(independent.edges.length,0);
});

test('a long circular chain can be inspected without recursive graph walks', () => {
  const nodes=Array.from({length:7000},(_,i)=>({ id:String(i),depends:[String((i+6999)%7000)] }));
  const topo=dependencyTopology(nodes);
  assert.equal(topo.clusters.length,1);
  assert.equal(topo.clusters[0].example.length,7001);
});
