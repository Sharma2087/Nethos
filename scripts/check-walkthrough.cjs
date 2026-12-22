// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

// Run through Node so Electron starts with disposable paths from the first instruction.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
if (!process.versions.electron) {
  const {spawnSync} = require('node:child_process');
  const home = fs.realpathSync(fs.mkdtempSync(path.join(require('node:os').tmpdir(),'nethos-walkthrough-')));
  try {
    const captures = process.env.NETHOS_TOUR_CAPTURES;
    const child = spawnSync(require('electron'), ['--user-data-dir='+path.join(home,'browser'), __filename], {
      stdio:'inherit',
      cwd:path.resolve(__dirname,'..'),
      env:{HOME:home,TMPDIR:home,...(captures && {NETHOS_TOUR_CAPTURES:'1'}),PATH:'/usr/bin:/bin',LANG:'en_US.UTF-8'},
      timeout:180000,
    });
    if (child.error) throw child.error;
    if (captures) {
      fs.mkdirSync(captures,{recursive:true});
      for (const name of fs.readdirSync(home).filter(n=>/^tour-[a-z-]+\.png$/.test(n)))
        fs.copyFileSync(path.join(home,name),path.resolve(captures,name));
    }
    process.exitCode = child.status ?? 1;
  } finally {
    fs.rmSync(home,{recursive:true,force:true});
  }
  return;
}

const {app, BrowserWindow, nativeTheme} = require('electron');
const dir = fs.realpathSync(process.env.HOME);
assert.equal(fs.realpathSync(process.env.TMPDIR), dir);
assert.ok(dir.includes('/nethos-walkthrough-') && !fs.existsSync(path.join(dir,'profile')));
assert.equal(app.getPath('userData'),path.join(dir,'browser'));
const profile = path.join(dir,'profile');
fs.mkdirSync(profile);
Object.assign(process.env, {
  NETHOS_DATA:profile, NETHOS_NO_SECRETS:'1',
  NETHOS_CLAUDE_HOME:path.join(dir,'claude'), NETHOS_CODEX_HOME:path.join(dir,'codex'),
  NETHOS_CURSOR_DB:path.join(dir,'cursor.db'), NETHOS_CURSOR_PROJECTS:path.join(dir,'cursor'),
});
fs.writeFileSync(path.join(profile,'settings.json'),JSON.stringify({
  refreshSeconds:0, sources:{claude:false,codex:false,cursor:false},
  agent:{provider:'anthropic-api',claudePath:path.join(dir,'disabled'),codexPath:path.join(dir,'disabled')},
}));
const { startServer } = require(path.resolve('dist/server.cjs'));
const wait = n => new Promise(r=>setTimeout(r,n));
let server;
app.dock?.hide();
app.whenReady().then(async () => {
  nativeTheme.themeSource = 'dark';
  server = await startServer({uiDir:path.resolve('dist/ui'),port:0});
  const win = new BrowserWindow({width:1160,height:830,show:false,useContentSize:true,
    titleBarStyle:'hiddenInset',trafficLightPosition:{x:10,y:19},webPreferences:{sandbox:true,backgroundThrottling:false}});
  const web = win.webContents, origin = new URL(server.url).origin;
  const failures = [];
  web.setWindowOpenHandler(()=>({action:'deny'}));
  web.session.webRequest.onBeforeRequest((r,reply)=>{
    const local=r.url.startsWith(origin+'/') || r.url.startsWith('data:') || r.url.startsWith('blob:'+origin);
    if(!local) failures.push('Unexpected request outside the test server');
    const action = /^\/api\/(?:guide\/ask|ask|jira|reply|mcp|thread|follow\/jira|project-loop\/review-reply)\b/.test(new URL(r.url).pathname);
    if (action) failures.push('Unexpected request: '+r.method+' '+new URL(r.url).pathname);
    reply({cancel:!local || action});
  });
  web.on('console-message',details=>{
    if(details.level==='error') failures.push(details.message.slice(0,160));
  });
  const run = (fn,...args)=>web.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
  const until = async (fn,...args)=>{
    for(let i=0;i<180;i++) { if(await run(fn,...args))return; await wait(65); }
    throw Error('Timed out: '+fn.toString()+' '+args.join(' '));
  };
  const visible = css=>until(q=>document.querySelector(q)?.getClientRects().length,css);
  const click = async css=>{
    await visible(css);
    assert.ok(await run(q=>{const b=document.querySelector(q); if(b.disabled)return false; b.click();return true;},css),css);
    await wait(95);
  };
  const button = async (label,scope='body')=>{
    await until((q,l)=>{const b=[...document.querySelectorAll(q+' button')].find(b=>b.getClientRects().length && b.innerText.trim().includes(l) && !b.disabled);if(b){b.click();return true;}},scope,label);
    await wait(95);
  };
  await win.loadURL(server.url);
  await visible('.welcome-tour[open]');
  const has = (q,str) => until((sel,s)=>document.querySelector(sel)?.innerText.includes(s),q,str);
  const key = async code => {web.sendInputEvent({type:'keyDown',keyCode:code});web.sendInputEvent({type:'keyUp',keyCode:code});await wait(130);};
  const checkSize = async selector => {
    const widths = await run(q=>[...document.querySelectorAll(q)].filter(n=>n.getClientRects().length).map(n=>[n.className,n.scrollWidth,n.clientWidth]).filter(([n,s,w])=>s>w+1),selector);
    assert.deepEqual(widths,[]);
  };
  // Every example must work in a new profile with no tools or accounts.
  const capture = async (name,selector='.welcome-tour')=>{
    if(!process.env.NETHOS_TOUR_CAPTURES)return;
    await run(async selector=>{
      await document.fonts.ready;
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
      await Promise.all(document.querySelector(selector).getAnimations({subtree:true})
        .filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})));
    },selector);
    await wait(120);
    const rect=await run(q=>{
      const {x,y,width,height}=document.querySelector(q).getBoundingClientRect();
      return {x:Math.floor(x),y:Math.floor(y),width:Math.ceil(width),height:Math.ceil(height)};
    },selector);
    const image=await web.capturePage(rect);
    fs.writeFileSync(path.join(dir,'tour-'+name+'.png'),image.toPNG());
  };
  const scene = label=>has('.tour-nav [aria-current]',label);
  assert.ok(await run(()=>matchMedia('(prefers-color-scheme: dark)').matches));
  assert.equal(await run(()=>document.documentElement.dataset.scheme),'light','First launch stays light on a dark system');
  await scene('Threads');
  await has('.tour-detail','feature/api-compat');
  const question=await run(()=>document.querySelector('.tour-detail p').textContent);
  assert.match(question,/older clients.*error format/);
  await checkSize('.tour-story h1,.tour-detail,.tour-actions');
  await capture('threads');
  await button('Try a sample reply','.tour-actions');
  await has('.sample-recipient',question);
  await has('.sample-recipient','HARBOR-8');
  await has('.sample-recipient','feature/api-compat');
  assert.ok(await run(()=>document.querySelector('.sample-recipient textarea').value.includes('API v2 header')));
  assert.equal(await run(()=>!!document.querySelector('.welcome-tour[open]')),false);
  assert.equal(await run(()=>!!document.querySelector('.sample-footer')),false,'Practice has one route back');
  await capture('reply','.sample-workspace');
  await button('Queue sample answer','.sample-recipient');
  await button('Simulate check-in','.sample-recipient');
  await has('.sample-receipt','Returned at check-in');
  await button('Back to tour','.sample-header');
  await scene('Threads');
  await click('.tour-thread:nth-child(2)');
  await has('.tour-detail','test/legacy-contract');
  await button('Open sample thread','.tour-actions');
  await has('.sample-recipient','test/legacy-contract');
  assert.equal(await run(()=>!!document.querySelector('.sample-recipient textarea')),false);
  await key('Escape');
  await has('.tour-detail','test/legacy-contract');
  await click('.tour-thread:nth-child(3)');
  await has('.tour-detail','docs/client-migration');
  await click('.tour-practice');
  await has('.sample-recipient','docs/client-migration');
  await button('Back to tour','.sample-header');
  await has('.tour-detail','docs/client-migration');
  await click('.tour-next');
  await scene('Overnight loops');
  await has('.tour-detail','Docker check passed');
  await capture('loops');
  await click('.tour-choice:nth-child(2)');
  await has('.tour-choice:nth-child(2)',question);
  await has('.tour-detail','No reply');
  await capture('decision');
  await key('Right');
  await scene('Activity');
  await has('.tour-detail',question);
  assert.equal(await run(()=>document.querySelectorAll('.tour-event').length),2,'One timeline row per question');
  await capture('activity');
  await click('.tour-event:nth-child(1)');
  await has('.tour-detail','matching message');
  await has('.tour-detail','Exit code 0');
  await key('Left');
  await scene('Overnight loops');
  await has('.tour-detail','No reply');
  await button('Jira','.tour-nav');
  await scene('Jira');
  await capture('jira');
  await click('.tour-preview');
  await has('.tour-detail','pipeline passed');
  await click('.tour-example-tabs > .view-info');
  const info='.view-help-dialog[open]';
  await has(info+' h2','See why a story is waiting');
  await has(info+' .help-example','HARBOR-8');
  await has(info+' .help-action','Blocked by');
  assert.equal(await run(q=>!!document.querySelector(q+' .help-steps[open], '+q+' .tutorial-controls'),info),false);
  await capture('info',info);
  await click(info+' .help-steps summary');
  assert.ok(await run(()=>{
    const pick=document.querySelector('.view-help-dialog[open] select[aria-label="Choose example"]');
    const lesson=Array.from(pick.options).find(o=>o.text==='Post a verified milestone to Jira');
    if(!lesson)return false;
    pick.value=lesson.value;
    pick.dispatchEvent(new Event('change',{bubbles:true}));
    return true;
  }));
  await has('.view-help-dialog[open] .tutorial-path','Jira updates');
  await has(info+' .help-steps','Post comment');
  await key('Escape');
  assert.equal(await run(()=>!!document.querySelector('.view-help-dialog[open]')),false,'escape closes nested help');
  await visible('.welcome-tour[open]');
  await scene('Jira');
  await button('Back','.tour-actions');
  await scene('Activity');
  await has('.tour-detail','matching message');
  await click('.tour-next');
  await has('.tour-detail','8ec05a3f9b10');
  await click('.tour-next');
  await has('.sample-sprint','HARBOR-7');
  await has('.sample-sprint','HARBOR-8');
  await button('Back to tour','.sample-header');
  await scene('Jira');
  await button('Finish tour','.tour-top');
  await until(()=>!document.querySelector('.welcome-tour[open]'));
  await visible('.side-look [aria-label="Light"][aria-pressed="true"]');
  await click('.side-look [aria-label="Match the system"]');
  await until(()=>document.documentElement.dataset.scheme==='dark');
  await click('.guide-launch');
  await button('Take a walkthrough','.guide-choices');
  await scene('Threads');
  nativeTheme.themeSource='light';
  await until(()=>document.documentElement.dataset.scheme==='light');
  await capture('light');
  win.setContentSize(378,680);
  await wait(200);
  for(const label of ['Threads','Overnight loops','Activity','Jira']) {
    await button(label,'.tour-nav');
    await scene(label);
    await checkSize('.welcome-tour,.tour-nav,.tour-body,.tour-example,.tour-list button,.tour-actions');
    if(label==='Overnight loops')await capture('narrow');
    if(label==='Jira'){
      await click('.tour-example-tabs > .view-info');
      await checkSize(info+', '+info+' .lesson-frame, '+info+' .help-action');
      await click(info+' summary');
      await checkSize(info+', '+info+' .help-steps, '+info+' .field');
      await key('Escape');
    }
  }
  win.setContentSize(1160,830);
  nativeTheme.themeSource='dark';
  await wait(180);
  console.log('First launch, all four sample scenes, replay, keyboard and narrow layout passed');
  // Follow one decision across Home, Threads, Workflow, Plan and Ask.
  await button('Threads','.tour-nav');
  await button('Skip tour','.welcome-tour');
  await click('.guide-launch');
  await button('Try sample workspace','.guide-choices');
  await visible('.sample-workspace');
  // The sample must keep focus and leave the underlying workspace untouched.
  await run(()=>document.querySelector('.sample-steps button').focus());
  for (const key of ['k', '\\']) {
    await run(key=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key,metaKey:true,bubbles:true})),key);
    await wait(120);
    assert.ok(await run(()=>document.querySelector('.sample-workspace').contains(document.activeElement)), 'Focus left the sample');
    assert.ok(await run(()=>!document.querySelector('.app.side-collapsed')), 'Shortcut folded the real sidebar');
  }
  await button('Open waiting question','.sample-workspace');
  await button('Queue sample answer','.sample-workspace');
  assert.ok(await run(()=>document.activeElement.textContent.includes('Simulate check-in')));
  await button('Cancel sample queue','.sample-workspace');
  assert.ok(await run(()=>document.activeElement.textContent.includes('Queue sample answer')));
  await has('.sample-receipt','draft is kept');
  await button('Queue sample answer','.sample-workspace');
  await button('Simulate check-in','.sample-workspace');
  assert.ok(await run(()=>document.activeElement.matches('.sample-receipt')));
  await has('.sample-receipt','Returned at check-in');
  await button('Home','.sample-steps');
  await has('.sample-priority','Answer picked up');
  await button('Workflow','.sample-steps');
  await has('.sample-workflow','Answer picked up');
  await button('Simulate Claude','.sample-workspace');
  await button('Plan','.sample-steps');
  await visible('.sample-sprint');
  await has('.sample-sprint','1 of 3 issues done');
  await has('.sample-sprint','3 of 8 points');
  await button('To do','.sample-sprint');
  await click('.ji-row');
  await click('.ji-related');
  await click('.ji-detail summary');
  await has('.ji-detail','Rae');
  await click('.ji-back');
  await has('.ji-title','HARBOR-7');
  await has('.ji-stages [aria-pressed="true"]','To do');
  await has('.sample-sprint','3 of 8 points');
  await click('.ji-related');
  await button('Open Codex question','.sample-sprint');
  await has('.sample-recipient','HARBOR-8');
  await button('Plan','.sample-steps');
  await click('.sample-steps > .view-info');
  await has(info+' .view-help-location','Sprint');
  await has(info+' .help-example','error.message');
  await click(info+' [aria-label="About Plan"]');
  await has(info+' .help-action','Features');
  await click(info+' .view-help-return');
  await has(info+' .help-example','HARBOR-7');
  await checkSize(info+', '+info+' .lesson-frame');
  await key('Escape');
  await visible('.sample-overlay:modal');
  await click('.sample-switch');
  await has('.sample-plan-totals','7 of 12');
  await button('Linear','.sample-source-choices');
  await has('.sample-plan-totals','7 of 12');
  await button('Repository docs','.sample-source-choices');
  await has('.sample-plan-totals','7 of 12');
  await button('Ask','.sample-steps');
  await button('Model options','.sample-ask');
  await visible('.sample-ask-settings');
  await button('Ask the sample','.sample-ask');
  await has('.sample-answer','7 of 12');
  await has('.sample-answer','received your reply');
  await button('See release scope','.sample-ask');
  await has('.sample-plan-totals','7 of 12');
  await button('Home','.sample-steps');
  // Independent projects, reset, and narrow light layout.
  await button('Spruce','.sample-projects');
  await button('Simulate opening the review','.sample-recipient');
  await has('.sample-recipient','Sample review opened');
  await button('Home','.sample-steps');
  await button('Northstar','.sample-projects');
  await button('Open sample checkout','.sample-recipient');
  await has('.sample-recipient','Sample checkout selected');
  await button('Reset sample','.sample-workspace');
  await has('.sample-priority','Open waiting question');
  nativeTheme.themeSource='light';
  win.setContentSize(440,700);
  await wait(400);
  assert.ok(await run(()=>matchMedia('(prefers-color-scheme: light)').matches));
  await checkSize('.sample-workspace,.sample-body,.sample-header,.sample-steps');
  await button('Plan','.sample-steps');
  await click('.ji-toggle');
  await run(()=>{
    const filter = document.querySelector('select[aria-label="Dependencies and flags"]');
    filter.value='blocks';
    filter.dispatchEvent(new Event('change',{bubbles:true}));
  });
  await has('.ji-title','HARBOR-8');
  assert.equal(await run(()=>document.querySelectorAll('.ji-row').length),1);
  await has('.sample-sprint','3 of 8 points');
  await checkSize('.sample-workspace,.sample-body,.sample-sprint,.ji-list,.ji-fields');
  win.setContentSize(1160,830);
  await wait(200);
  await button('Exit sample','.sample-workspace');
  // Open every tutorial and verify its companion handbook image loads.
  await click('.guide-launch');
  await button('Tutorials','.guide-choices');
  await visible('.guide-handbook[open]');
  const pagecount=await run(()=>document.querySelectorAll('.handbook-content > nav button').length);
  assert.equal(pagecount,15);
  let lessons=0;
  for(let i=1;i<=pagecount;i++){
    await click('.handbook-content > nav button:nth-child('+i+')');
    const total=await run(()=>document.querySelector('.guide-handbook .tutorial select')?.options.length || 1);
    for(let j=0;j<total;j++){
      if(j>0)await run(idx=>{const select=document.querySelector('.guide-handbook .tutorial select');select.selectedIndex=idx;select.dispatchEvent(new Event('change',{bubbles:true}));},j);
      await visible('.guide-handbook .tutorial-rows button');
      await has('.guide-handbook .tutorial-instruction','Step 1 of 3');
      const frames = [];
      for(let step=0;step<3;step++){
        if (i===1 && !j && step===1) {
          await run(()=>document.querySelector('.guide-handbook .tutorial-rows button').focus());
          await key('Right');
          await has('.guide-handbook .tutorial-instruction','Step 2 of 3');
        } else if(step) await button('Next','.guide-handbook .tutorial-controls');
        if (step===1 && frames[0].includes('feature/api-compat') && frames[0].includes('Candidate'))
          await capture('merge-help','.guide-handbook .tutorial');
        await checkSize('.guide-handbook .lesson-frame, .guide-handbook .tutorial-caption');
        frames.push(await run(()=>document.querySelector('.guide-handbook .lesson-frame').innerText.trim()));
      }
      assert.ok(frames.every(Boolean) && new Set(frames).size===3,'Distinct sample frames for page '+i+' lesson '+j);
      if(frames[0].includes('1 conflict'))await capture('health-example','.guide-handbook .tutorial');
      await has('.guide-handbook .tutorial-instruction','Step 3 of 3');
      lessons++;
    }
    await button('Reference','.guide-handbook .help-mode');
    await until(()=>document.querySelector('.handbook-content article > figure .handbook-shot img')?.naturalWidth>0);
    if(i===1) {
      await click('.handbook-content article > figure .handbook-shot');
      await visible('.guide-handbook.image-open');
      await click('.handbook-content article > figure .handbook-shot');
    }
    await button('Tutorial','.guide-handbook .help-mode');
  }
  console.log('Tutorials checked',lessons,'handbook pages',pagecount);
  await click('.guide-handbook [aria-label="Close tutorials"]');
  await wait(200);
  if(!await run(()=>!!document.querySelector('.guide-choices'))) await click('.guide-launch');
  await button('Try sample workspace','.guide-choices');
  await visible('.sample-workspace');
  await button('Exit sample','.sample-workspace');
  await click('.home-toolbar .view-info');
  await has(info+' .view-help-location','Home');
  await has(info+' .help-example','Waiting on you');
  await capture('home-help',info);
  await click('.view-help-dialog[open] [aria-label="Close view help"]');
  await click('[data-guide="tools"]');
  await click('.view-info[aria-label="About Connected tools"]');
  await has(info+' .view-help-location','Connected tools');
  await has(info+' .help-action','Set up for Home');
  await has(info+' .help-action','Preview read');
  await key('Escape');
  await click('[data-guide="home"]');
  await win.loadURL(server.url);
  await visible('.home-toolbar');
  await wait(500);
  assert.equal(await run(()=>!!document.querySelector('.welcome-tour[open]')),false,'Tour should stay dismissed');
  await visible('.side-look [aria-label="Match the system"][aria-pressed="true"]');
  console.log('Guide replay and persistence passed');
  const layout = () => run(() => {
    const rect = s => document.querySelector(s).getBoundingClientRect();
    const btn = rect('.side-toggle');
    // DOM hit testing alone misses a native title-bar drag rectangle. Check
    // the entire button in the hidden, preview and pinned layouts.
    const clear = [...document.querySelectorAll('.sidebar-top.drag, .main > .header.drag')].every(el=>{
      const r=el.getBoundingClientRect();
      return !r.width || r.left>=btn.right || r.right<=btn.left || r.bottom<=btn.top || r.top>=btn.bottom;
    });
    return {x:btn.x, y:btn.y, left:rect('.main').left, width:rect('.sidebar').width,
      pinned:localStorage.getItem('nethos-side') === '0',
      clear,
      reachable:!!document.elementFromPoint(btn.x+12,btn.y+12)?.closest('.side-toggle')};
  });
  const pinned = await layout();
  assert.ok(pinned.clear,'Window drag regions must leave the sidebar button clear');
  assert.ok(pinned.x>=76 && pinned.reachable && pinned.width===pinned.left && pinned.pinned);
  const point = (x,y) => web.sendInputEvent({type:'mouseMove', x, y});
  const preview = async () => {
    point(pinned.x+12,pinned.y+12);
    await visible('.side-peek .sidebar');
    assert.deepEqual(await layout(), {...pinned,left:0,pinned:false});
  };
  const pressToggle = async () => {
    for (const type of ['mouseDown','mouseUp']) web.sendInputEvent({type,button:'left',clickCount:1,x:pinned.x+12,y:pinned.y+12});
    await wait(220);
  };
  await click('.side-toggle');
  const hidden = {...pinned,left:0,width:0,pinned:false};
  assert.deepEqual(await layout(),hidden);
  assert.ok(await run(()=>document.querySelector('.main > .header h1').getBoundingClientRect().left >= 116));
  point(1,200);
  await wait(180);
  assert.deepEqual(await layout(),hidden,'The screen edge should stay clear');
  await pressToggle();
  assert.deepEqual(await layout(),pinned,'Clicking without waiting for a preview should pin the sidebar');
  await pressToggle();
  assert.deepEqual(await layout(),hidden);
  point(1,200);
  await until(()=>!document.querySelector('.side-toggle').matches(':hover'));
  await preview();
  point(90,165);
  await wait(190);
  await visible('.sidebar [data-guide="tools"]');
  point(540,310);
  await wait(250);
  assert.deepEqual(await layout(),hidden);
  await preview();
  await key('Escape');
  assert.deepEqual(await layout(),hidden);
  point(540,310);
  await until(()=>!document.querySelector('.side-toggle').matches(':hover'));
  await preview();
  await pressToggle();
  assert.deepEqual(await layout(),pinned);
  await pressToggle();
  assert.deepEqual(await layout(),hidden,'A click to hide must win over a stationary pointer');
  point(540,310);
  await until(()=>!document.querySelector('.side-toggle').matches(':hover'));
  await preview();
  await click('.guide-launch');
  await visible('.guide-panel');
  const guidePosition = () => run(()=>{
    const {x,y}=document.querySelector('.guide-panel').getBoundingClientRect();
    return [x,y];
  });
  const openedAt=await guidePosition();
  point(540,310);
  await wait(250);
  assert.deepEqual(await layout(),hidden);
  assert.deepEqual(await guidePosition(),openedAt,'The guide should stay put as the preview hides');
  await key('Escape');
  await until(()=>document.activeElement.matches('.side-toggle'));
  await preview();
  await click('.side-find [aria-label="Projects"]');
  await visible('.project-quick[open]');
  await click('.project-quick footer button');
  await until(()=>document.activeElement.matches('.project-library input'));
  await key('Escape');
  await until(()=>!document.querySelector('.project-picker[open]'));
  await run(()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',metaKey:true,cancelable:true})));
  await until(()=>document.activeElement.matches('.project-library input'));
  await click('[aria-label="Close projects"]');
  point(540,310);
  // Reproduce a blocked checkout at launch without changing macOS permissions.
  const snapshot = await server.engine.current();
  snapshot.accessIssues = [{path:path.join(dir,'Documents','Harbor','.git'),code:'EPERM',operation:'read'}];
  win.setContentSize(440,700);
  // Reopening only the token fragment can keep the same document and overview.
  await new Promise(resolve=>{
    web.once('did-finish-load',resolve);
    web.reload();
  });
  await visible('.home-toolbar');
  assert.deepEqual(await layout(),hidden,'Pin choice should survive a reload');
  await visible('.folder-access-compact');
  assert.ok(await run(()=>{
    const rect = selector=>document.querySelector(selector).getBoundingClientRect();
    const notice = rect('.folder-access-compact');
    return notice.top >= Math.max(rect('.home-toolbar').bottom,rect('.side-toggle').bottom) &&
      notice.left >= 0 && notice.right <= innerWidth;
  }), 'Folder access stays below the title bar and inside the narrow window');
  web.setZoomFactor(0.8);
  await until(()=>document.querySelector('.side-toggle').getBoundingClientRect().left * 0.8 >= 76);
  assert.ok((await layout()).clear,'The zoomed-out title bar must leave the toggle clickable');
  web.setZoomFactor(1);
  await until(x=>document.querySelector('.side-toggle').getBoundingClientRect().left===x,hidden.x);
  await click('.folder-access-compact > summary');
  await button('Check access again','.folder-access-compact');
  await until(()=>!document.querySelector('.folder-access-compact'));
  win.setContentSize(1160,830);
  await run(()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'\\',metaKey:true,cancelable:true})));
  await visible('.sidebar [data-guide="tools"]');
  assert.deepEqual(await layout(),pinned);
  console.log('Sidebar preview, pinning, hover exit, keyboard and project picker passed');
  // Both samples must work before a model, project or tracker is configured.
  await click('[data-guide="widgets"]');
  const draftWidget = text => run(value=>{
    const input=document.querySelector('.widget-maker .wm-ask textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,value);
    input.dispatchEvent(new Event('input',{bubbles:true}));
  },text);
  await draftWidget('A searchable branch list');
  await click('.widget-maker [aria-label="About Widgets"]');
  await has(info+' .help-action','Release blockers');
  await has(info+' .help-example','9 blocked');
  await capture('widget-help',info);
  await click(info+' .help-steps summary');
  await has(info+' .help-steps','Source data');
  assert.ok(await run(q=>!document.querySelector(q).innerText.includes('Branch directory'),info));
  await key('Escape');
  assert.equal(await run(()=>document.querySelector('.widget-maker[open] .wm-ask textarea')?.value),'A searchable branch list');
  assert.equal(await run(()=>!!document.querySelector('.view-help-dialog[open]')),false);
  await draftWidget('');
  await button('Release blockers','.wc-examples');
  await has('.wc-demo','Sample data');
  await button('Blocked','.wc-key');
  await has('.wc-detail','Sam');
  await button('Matrix','.wc-top');
  await visible('.wc[data-mode="matrix"]');
  await button('Examples','.wc-demo');
  await button('Agent workload','.wc-examples');
  await button('Waiting','.wc-key');
  await has('.wc-detail','api/sessions');
  await button('Codex','.wc-list');
  await has('.wc-top','3 threads');
  await has('.wc-detail','api/sessions');
  await checkSize('.widget-maker,.wc-demo,.wc-detail');
  await capture('widget-canvas','.wc-demo');
  await key('Escape');
  console.log('Interactive widget examples passed');
  await require('./check-shared-context.cjs')({dir, nativeTheme, run, until, visible, click, button, has, key, checkSize, capture});
  await require('./check-project-views.cjs')({win, nativeTheme, run, until, visible, click, button, has, key, checkSize, capture});
  assert.deepEqual(failures,[]);
  console.log('Walkthrough passed');
}).catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{server?.close();app.exit(process.exitCode||0);});
