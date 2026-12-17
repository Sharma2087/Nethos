// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

const assert = require('node:assert/strict');

module.exports = async function checkProjectViews({win, nativeTheme, run, until, visible, click, has, key, checkSize, capture}) {
  const tabs = ['overview','chats','coord','inbox','plan','work','health','ask'];
  const switcher = '.side-look [role="switch"]';
  for (const [scheme, glass, width] of [['dark', false, 1360],['light', false, 974],['light', true, 1040],['dark', true, 1100]]) {
    win.setContentSize(width,800);
    nativeTheme.themeSource = scheme;
    await until((w,s)=>innerWidth===w && document.documentElement.dataset.scheme===s,width,scheme);
    if (await run(()=>document.documentElement.hasAttribute('data-glass')) !== glass) await click(switcher);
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
      await capture((glass?scheme+'-glass':scheme)+'-'+id,'.app');
      if (id === 'overview') {
        const name = glass ? scheme+'-glass' : scheme;
        const move = (x,y) => win.webContents.sendInputEvent({type:'mouseMove',x,y});
        move(540,310);
        await until(()=>!document.querySelector('.side-toggle').matches(':hover'));
        await click('.side-toggle');
        const frame = () => run(() => {
          const main=document.querySelector('.main').getBoundingClientRect();
          const title=document.querySelector('.project-header h1').getBoundingClientRect();
          const button=document.querySelector('.side-toggle').getBoundingClientRect();
          return [main.left,main.width,title.left,button.right,button.top];
        });
        const hidden=await frame();
        assert.ok(hidden[0]===0 && hidden[1]===width && hidden[2] > hidden[3]);
        await capture(name+'-hidden','.app');
        // Wait for the new hit target after the sidebar leaves the layout.
        await run(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))));
        move(Math.round(hidden[3]-12),Math.round(hidden[4]+12));
        await visible('.side-peek .sidebar');
        assert.deepEqual(await frame(),hidden);
        assert.ok(await run(()=>getComputedStyle(document.querySelector('.sidebar')).backgroundColor.startsWith('rgb(')));
        await checkSize('.sidebar, .sidebar-top, .side-find, .sidebar-foot');
        await capture(name+'-preview','.app');
        await click('.side-toggle');
        move(520,280);
        await visible('.sidebar [data-guide="tools"]');
      }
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
          await visible('.rl-entry');
          await until(()=>!document.querySelector('.coord-bar option[value="threads"],.coord-workspace .ig'));
          await click('.rl-entry button.primary');
          await has('.rl-window[open]','No eligible threads');
          const chooseMode = mode => run(mode=>{
            const select=document.querySelector('.rl-setup .rl-pair select');
            select.value=mode;
            select.dispatchEvent(new Event('change',{bubbles:true}));
          },mode);
          await chooseMode('assist');
          await has('.rl-setup','Only you can send them');
          await chooseMode('auto');
          await visible('.rl-rules');
          await until(()=>document.querySelector('.rl-setup select:has(option[value="exact"])')?.value==='90');
          await click('.rl-route summary');
          await has('.rl-route','Same intent');
          await click('.rl-rules > .rl-option input');
          await has('.rl-route','Your goal settles the question');
          await capture('goal-route','.rl-window');
          await click('.rl-route-flow button');
          await has('.rlt-decision','Save the full local audit report');
          await has('.rlt-status','Both reviews agree');
          await until(()=>!document.querySelector('.rl-window > footer')?.getClientRects().length);
          await click('.rlt-options summary');
          await has('.rlt-options','Recommended by the thread');
          await checkSize('.rl-window, .rl-main, .rlt-decision, .rlt-options');
          await capture('goal-example','.rl-window');
          await key('Escape');
          await until(()=>document.activeElement?.matches('.rl-route-flow button'));
          await click('.rl-route-flow button');
          await click('.rlt-back');
          await until(()=>document.activeElement?.matches('.rl-route-flow button'));
          await click('.rl-rules .rl-line button');
          await visible('.rl-rule textarea');
          await chooseMode('observe');
          await until(()=>!document.querySelector('.rl-rules'));
          await key('Escape');
          await until(()=>!document.querySelector('.rl-window[open]'));
          // Exercise the real timeline and keyboard transitions without starting
          // a loop. Supply only the two read responses for a fictional past run.
          await run(()=>{
            const original=window.fetch;
            window.restoreHistoryFixture=()=>{window.fetch=original;delete window.restoreHistoryFixture;};
            const goal='Keep local evidence of every retry and its result.';
            const thread='demo:retry', id='demo-loop', at=Date.now()-3600000;
            const summary={id,state:'expired',goal,started:at-1000,until:at+1800000,mode:'auto',count:1};
            const question='Which retry results should I keep?', answer='Save the full local audit report';
            const review={id:'choice',at,thread,turn:'first',kind:'review',title:'Reply reserved',basis:'goal',question,answer,
              detail:'The summary omits individual results.',confidence:94,decision:{reviewer:'codex',goalQuote:goal,
                options:['Keep a summary only',answer],recommended:0,selected:1,outcome:'verified',
                verification:'The report preserves every result.'}};
            const events=[
              {id:'hold',at:at+300000,thread,turn:'next',kind:'owner',title:'Your decision',
                question:'Should I change the retention period?',detail:'Changing the policy needs your approval.'},
              {id:'confirmed',at:at+8000,thread,turn:'first',kind:'confirmed',title:'Reply visible in thread',question,answer,detail:'The transcript contains the matching message.'},
              review,
            ];
            let project;
            window.fetch=(url,init)=>{
              if(typeof url!=='string' || !url.startsWith('/api/loop-runs')) return original(url,init);
              if(init?.method && init.method!=='GET') throw Error('Unexpected loop write');
              if(url.includes('?')){
                project=new URL(url,location.href).searchParams.get('project');
                return Promise.resolve(Response.json([{...summary,projects:[project]}]));
              }
              const members=[{id:thread,project,projectName:'Harbor API',title:'Retry audit',branch:'feature/api-compat',tool:'codex'}];
              const draft={goal,minutes:30,mode:'auto',match:'meaning',allowGoal:true,rules:[],reviewer:'codex'};
              return Promise.resolve(Response.json({candidates:[],statuses:[],sending:false,
                runs:[{...summary,members,draft,events,reviews:3,sends:1}]}));
            };
            window.dispatchEvent(new Event('nethos-runs-changed'));
          });
          await click('.rl-overview-row');
          await has('.rlt','2 questions');
          await capture('goal-log','.rl-window');
          await click('.rlt-open[data-event="choice"]');
          await has('.rlt-result','Reply in thread');
          await has('.rlt-support','The report preserves every result.');
          await has('.rlt-nav','Open thread');
          await capture('goal-detail','.rl-window');
          await click('.rlt-actions button');
          await until(()=>document.activeElement?.matches('.rlt-rule textarea'));
          await key('Escape');
          await visible('.rlt-actions button');
          await key('Escape');
          await until(()=>document.activeElement?.dataset.event==='choice');
          await click('.rlt .rl-option input');
          await until(()=>document.querySelectorAll('.rlt-open').length===1);
          await click('.rlt-open[data-event="hold"]');
          await has('.rlt-result','Needs you');
          await click('.rlt-back');
          await key('Escape');
          await until(()=>!document.querySelector('.rl-window[open]'));
          await run(()=>{ window.restoreHistoryFixture(); window.dispatchEvent(new Event('nethos-runs-changed')); });
          await board('rules');
          await has('.coord-workspace','Saved rules');
          await until(()=>!document.querySelector('.coord-workspace .rule-editor'));
          await click('.rules .rule-actions .primary');
          await visible('.rule-editor .rule-builder');
          await click('.rule-editor .ghost');
          await until(()=>!document.querySelector('.coord-workspace .rule-editor'));
          await board('review');
          await visible('.thread-review-controls');
          await board('loop');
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
