// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ANSWER_FORMATS } from '../src/core/agent/types';
import { Markdown } from '../ui/src/markdown';
import { replyChartSpec, MAX_VIEW_LENGTH } from '../ui/src/replyVisual';

const output = (text:string, streaming = false) => renderToStaticMarkup(createElement(Markdown,{text,streaming}));
const pie = {title:'Sample data',data:{values:[{phase:'Review',n:3},{phase:'Build',n:5}]},mark:{type:'arc',innerRadius:30},
  encoding:{theta:{field:'n',type:'quantitative'},color:{field:'phase',type:'nominal'}},
  params:[{name:'picked',select:{type:'point',fields:['phase']},bind:'legend'}]};

test('Ask instructions distinguish requested sample data from project evidence and offer actual rendering formats', () => {
  for (const item of ['Sample data','actual project work','pie showData','vega-lite','html-preview','system diagrams','tables']) assert.ok(ANSWER_FORMATS.includes(item),item);
});

test('one completed reply can compose multiple independent views with diagrams, cards and tables', () => {
  const answer = output(['~~~vega-lite',JSON.stringify(pie),'~~~','','~~~html-preview','<article>Review</article>','~~~','','|Phase|Count|','|---|---:|','|Review|3|','','~~~mermaid','pie title Sample data','"Review" : 3','~~~'].join('\n'));
  assert.equal(answer.match(/class="reply-view"/g)?.length,2);
  assert.match(answer,/<table>/);
  assert.match(answer,/class="reply-diagram"/);
  assert.doesNotMatch(answer,/<article>Review|<iframe/);
});

test('streaming never installs partial views, interrupted source is readable and ordinary HTML examples stay as code', () => {
  const block = '~~~~vega-lite\n'+JSON.stringify(pie)+'\n~~~';
  assert.match(output(block,true),/Receiving visual/);
  assert.doesNotMatch(output(block,true),/class="reply-view"/);
  assert.match(output(block),/reply-code/);
  assert.match(output(block.slice(0,-3)+'~~~~'),/class="reply-view"/);
  assert.match(output('~~~html\n<article>Example</article>\n~~~'),/Preview HTML/);
  assert.match(output('~~~json\n'+JSON.stringify({...pie,$schema:'https://vega.github.io/schema/vega-lite/v6.json'})+'\n~~~'),/Preview chart/);
  assert.doesNotMatch(output('~~~html\n<article>Example</article>\n~~~'),/class="reply-view"/);
  assert.match(output('~~~html-preview\n'+ 'x'.repeat(MAX_VIEW_LENGTH+1)+'\n~~~'),/too large for a preview/);
});

test('a portable chart keeps its actual data, style and selection; unavailable data and excessive work fall back', () => {
  assert.deepEqual(replyChartSpec(JSON.stringify({...pie,$schema:'https://vega.github.io/schema/vega-lite/v6.json'})),pie);
  assert.deepEqual(replyChartSpec(JSON.stringify({data:pie.data,layer:[{mark:'point'},{mark:'line'}]})).layer,[{mark:'point'},{mark:'line'}]);
  const named = {...pie,data:{name:'tasks'},datasets:{tasks:pie.data.values}};
  assert.deepEqual(replyChartSpec(JSON.stringify(named)),pie);
  for (const source of [
    JSON.stringify({...named,data:{name:'absent'}}),
    '{',JSON.stringify({...pie,data:{url:'https://example.invalid/data.json'}}),
    JSON.stringify({...pie,data:{values:[{phase:['one','two']}]}}),
    JSON.stringify({...pie,data:{values:Array.from({length:1001},()=>({n:3}))}}),
    JSON.stringify({...pie,transform:[{lookup:'phase',from:{data:{name:'outside'}}}]}),
    JSON.stringify({...pie,params:[{name:'picked',bind:{input:'range',element:'#app'}}]}),
  ]) assert.throws(()=>replyChartSpec(source));
});
