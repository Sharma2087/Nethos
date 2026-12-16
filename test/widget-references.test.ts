// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { addReferences, WidgetReferences } from '../ui/src/views/WidgetReferences';

test('design references stay collapsed, identify the designer and expose a remove control per image', () => {
  const html = renderToStaticMarkup(createElement(WidgetReferences, {
    value:{references:['data:image/png;base64,YQ==','data:image/jpeg;base64,Yg=='],designNotes:'Keep it compact'},
    onChange() {}, onProcessing() {}, designer:'Codex', disabled:false,
  }));
  assert.match(html, /<details class="wm-references"><summary>Design references/);
  assert.match(html, /2 images \+ notes/);
  assert.match(html, /Codex receives these references/);
  assert.match(html, /Remove screenshot 1/);
  assert.match(html, /Remove screenshot 2/);
});

test('style import adds bounded text to the current draft and rejects invalid inputs without replacing it', async () => {
  const previous = {designNotes:'One plot',references:['a','b']};
  const file = (text:string,name='SKILL.md') => new File([text],name);
  const result = await addReferences(previous,[file('Use short labels')],true);
  assert.equal(result.designNotes, 'One plot\n\nUse short labels');
  assert.deepEqual(result.references, previous.references);
  await assert.rejects(addReferences(previous,[file('x'.repeat(1995))],true), /2,000/);
  await assert.rejects(addReferences(previous,[file('x\0y')],true), /plain text/);
  await assert.rejects(addReferences(previous,[file('x','data.csv')],true), /\.md or \.txt/);
  await assert.rejects(addReferences(previous,[file('x'),file('y')],false), /three screenshots/);
  await assert.rejects(addReferences(previous,[file('x')],false), /PNG, JPEG or WebP/);
  assert.deepEqual(previous, {designNotes:'One plot',references:['a','b']});
});
