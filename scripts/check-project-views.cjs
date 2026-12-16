// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

const assert = require('node:assert/strict');

module.exports = async function checkProjectViews({win, nativeTheme, run, until, visible, click, has, key, checkSize, capture}) {
  const tabs = ['overview','chats','coord','inbox','plan','work','health','ask'];
  const switcher = '.side-look [role="switch"]';
  for (const [scheme, glass, width] of [['dark', false, 1360],['light', false, 974],['dark', true, 1100]]) {
    win.setContentSize(width,800);
    nativeTheme.themeSource = scheme;
    await until((w,s)=>innerWidth===w && document.documentElement.dataset.scheme===s,width,scheme);
    if (glass) await click(switcher);
    await until(g=>document.documentElement.hasAttribute('data-glass')===g,glass);
    for (const id of tabs) {
      const selector = '.project-tabs [data-guide="'+id+'"]';
      await until(q=>!!document.querySelector(q), selector);
      await run(q=>{
        const tab=document.querySelector(q);
        if(tab.tagName==='BUTTON') tab.click();
        else {
          const select=tab.parentElement;
          select.value=tab.value;
          select.dispatchEvent(new Event('change',{bubbles:true}));
        }
      },selector);
      await until(q=>document.querySelector(q)?.matches('[aria-current="page"],option:checked'),selector);
      await visible('.project-tabbar .view-info');
      if (['overview','chats','coord'].includes(id)) {
        await has('.scan-notice','Agent scanning is off');
        assert.doesNotMatch(await run(()=>document.querySelector('.app').innerText),
          /No requests to review|No matching threads|Search for older work/);
      }
      await checkSize('.app, .project-tabbar, .project-tabs, .content, .scan-notice');
      await capture((glass?'glass':scheme)+'-'+id,'.app');
      if (!glass && scheme==='dark') {
        if (id === 'chats') {
          await click('.scan-notice button');
          await until(()=>document.activeElement.matches('.settings-dialog .section-title') && document.activeElement.innerText.toLowerCase()==='scanning');
          await key('Escape');
          await until(()=>!document.querySelector('.settings-dialog[open]'));
        }
        if (id === 'coord') {
          const board = value => run(value=>{
            const el=document.querySelector('.coord-bar select');
            el.value=value;
            el.dispatchEvent(new Event('change',{bubbles:true}));
          },value);
          await board('loop');
          await click('.rl-entry button');
          await has('.rl-window[open]','No eligible threads');
          await key('Escape');
          await until(()=>!document.querySelector('.rl-window[open]'));
          await board('threads');
          await visible('.scan-notice');
        }
        if (id === 'work') await has('.content','feature/api-compat');
        if (id === 'ask') {
          await click('.composer-chip[title="Branch"]');
          await has('.composer-pop','feature/api-compat');
          await run(()=>[...document.querySelectorAll('.composer-pop button')].find(b=>b.innerText.includes('feature/api-compat')).click());
          await has('.ask-starters','What should I check before merging?');
          await click('.composer-chip[title="Branch"]');
          await has('.composer-pop','Whole project');
          await key('Escape');
        }
        await click('.project-tabbar .view-info');
        await visible('.view-help-dialog[open] .lesson-frame');
        await checkSize('.view-help-dialog[open], .view-help-dialog[open] .lesson-frame');
        await key('Escape');
        await until(()=>!document.querySelector('.view-help-dialog[open]'));
      }
    }
  }
  await click(switcher);
  for (const page of ['home','tools']) {
    await click('button[data-guide="'+page+'"]');
    if(page==='home') await has('.home-notice','Agent scanning is off');
    await capture('dark-'+page,'.app');
  }
  console.log('Project navigation, section help and themes passed');
};
