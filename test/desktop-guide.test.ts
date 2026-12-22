// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { guideAnswer, guideInput, guidePrefs, manualContext } from '../src/core/desktop-guide';
import { findGuideTopics, isGuideTopic } from '../src/core/guide-topics';
import { DEFAULT_SETTINGS } from '../src/core/settings';

test('a new profile welcomes once, with hide and restore surviving new reads', () => {
  const dir = mkdtempSync(path.join(tmpdir(),'welcome-guide-'));
  try {
    assert.deepEqual(guidePrefs(undefined,dir), { seen:false, enabled:true, welcome:false });
    assert.equal(guidePrefs('claim',dir).welcome,true);
    assert.equal(guidePrefs('claim',dir).welcome,false);
    guidePrefs('hide',dir);
    assert.deepEqual(guidePrefs('claim',dir), { seen:true, enabled:false, welcome:false });
    guidePrefs('enable',dir);
    assert.deepEqual(guidePrefs(undefined,dir), { seen:true, enabled:true, welcome:false });
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('guide inputs require a supported route, question and project-bound chat', () => {
  const body = {route:'claude-handoff',question:' Set up a project '};
  assert.deepEqual(guideInput(body),{question:'Set up a project',route:body.route,screen:'home',project:undefined,thread:undefined});
  for (const patch of [{route:'claude-cli'},{route:'unknown'},{question:' '},{question:'z'.repeat(2001)},{thread:'other'},{project:{}}]) {
    assert.throws(()=>guideInput({...body,...patch}));
  }
});

test('local shortcuts and manual retrieval work without a model', () => {
  assert.equal(findGuideTopics('group my project folders','home')[0],'projects');
  assert.equal(findGuideTopics('widget chart','plan')[0],'widgets');
  assert.ok(findGuideTopics('','chats').includes('chats'));
  assert.equal(findGuideTopics('merge branch','work')[0],'work');
  assert.equal(isGuideTopic('__proto__'),false);
  const manual = '# Intro\n\n' + ('Ordinary text. '.repeat(150)+'\n\n').repeat(12) + '## Share a widget\n\nExport the widget recipe to share your chart.';
  const section = manualContext(manual,{screen:'overview',question:'How can I share a widget?'});
  assert.ok(section.includes('Export the widget recipe'));
  assert.ok(section.length<=9000);
});

test('a Claude Code handoff is prepared locally and clips selected chat evidence', async () => {
  const input = guideInput({route:'claude-handoff',question:'Where are my chats?',screen:'chats'});
  const response = await guideAnswer(input,{project:'Harbor',title:'Search API',excerpt:'OMITTED'+'A'.repeat(2000)},'A local manual.',DEFAULT_SETTINGS.agent,new AbortController().signal,async()=>{ throw Error('provider invoked'); });
  assert.match(response.brief!,/Harbor/);
  assert.match(response.brief!,/A local manual/);
  assert.match(response.brief!,/Search API/);
  assert.doesNotMatch(response.brief!,/OMITTED/);
});

test('direct answers use the selected provider and only known navigation targets', async () => {
  const ctl = new AbortController();
  for (const route of ['codex-cli','anthropic-api']) {
    const input = guideInput({route,question:'How to make a graph?',screen:'ask'});
    for (const destination of ['widgets','arbitrary-command']) {
      const result = await guideAnswer(input,{},'Guide',DEFAULT_SETTINGS.agent,ctl.signal,async(agent,_system,context,_question,signal)=>{
        assert.equal(agent.provider,route);
        assert.equal(signal,ctl.signal);
        assert.match(context,/Guide/);
        assert.doesNotMatch(context,/"excerpt"/);
        return {output:JSON.stringify({answer:'Open the widget builder.',destination}),provider:route,model:undefined};
      });
      assert.equal(result.answer,'Open the widget builder.');
      assert.equal(result.destination,destination==='widgets'?'widgets':undefined);
    }
  }
});

test('each guide destination has readable instructions and a real local screenshot', async () => {
  const { HANDBOOK, handbookOrder, screenshotPath, pageTopic, guideTasks } = await import('../src/core/guide-handbook');
  const { topicIds } = await import('../src/core/guide-topics');
  const { readFileSync } = await import('node:fs');
  assert.deepEqual([...handbookOrder].sort(),[...topicIds].sort());
  assert.equal(pageTopic('coord'),'coordinate');
  for (const {figure} of guideTasks) if(figure) {
    assert.ok(figure.caption.length>15);
    assert.equal(readFileSync(path.join('ui/public/handbook',figure.file)).readUInt32BE(0),0x89504e47);
  }
  for (const id of handbookOrder) {
    assert.ok(HANDBOOK[id].steps.length >= 2);
    assert.ok(HANDBOOK[id].caption.length > 15);
    const bytes = readFileSync(path.join('ui/public',screenshotPath(id)));
    assert.equal(bytes.readUInt16BE(0),0xffd8,id);
    assert.equal(bytes.readUInt16BE(bytes.length-2),0xffd9,id);
  }
});

test('every guide page and contextual lesson is reachable with complete, fictional steps', async () => {
  const { handbookOrder, askGuideReference } = await import('../src/core/guide-handbook');
  const { tutorialsFor, preferredLesson, tutorialPath } = await import('../ui/src/views/tutorials');
  const { Icon } = await import('../ui/src/icons');
  const titles = new Set<string>();
  for (const page of handbookOrder) {
    const lessons = tutorialsFor(page);
    assert.ok(lessons.length);
    for (const item of lessons) {
      assert.equal(item.page, page);
      assert.ok(tutorialPath(item).includes('→'));
      assert.ok(!titles.has(item.title), item.title);
      titles.add(item.title);
      assert.equal(item.steps.length, 3);
      assert.equal(new Set(item.steps.map(step => step[1])).size, item.steps.length);
      for (const [icon, label, example, instruction] of item.steps) {
        assert.ok(Icon({name:icon}), icon);
        assert.ok(label && example && instruction.length > 25, item.title);
      }
    }
  }
  assert.equal(askGuideReference('Where are the tutorials?', 'work'), 'home');
  const plan = tutorialsFor('plan');
  assert.equal(plan[preferredLesson(plan, 'merge')].path, 'Merge order');
  assert.equal(preferredLesson(plan, 'workThreads'), 0);
  assert.equal(tutorialsFor('threads')[0].page, 'chats');
  assert.equal(tutorialsFor('workThreads')[0].page, 'work');
  assert.deepEqual(tutorialsFor('trackers').map(t => t.path),
    ['Trackers', 'Trackers → Jira', 'Trackers → Linear', 'Trackers → Planning documents']);
  for (const task of tutorialsFor('trackers')) assert.ok(titles.has(task.title));
});

test('each info example shows evidence immediately without actions or a player', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { HelpExample } = await import('../ui/src/views/TutorialScene');
  const ids: Parameters<typeof HelpExample>[0]['id'][] = [
    'home','overview','chats','coordinate','inbox','plan','work','health','ask','widgets','homeWidgets','tools',
    'sprint','threads','loop','workstreams','review','timeline','context','decisions','rules','lanes','areas','graph',
    'merge','forecast','trackers','branches','workThreads','cleanup',
  ];
  const visuals = new Map(ids.map(id => [id, renderToStaticMarkup(HelpExample({id}))]));
  assert.equal(new Set(visuals.values()).size, ids.length);
  for (const [id, visual] of visuals) {
    assert.doesNotMatch(visual, /<(button|input|video|iframe|script|a)\b/, id);
    assert.ok(visual.replace(/<[^>]+>/g,'').length > 20, id);
  }
  assert.match(visuals.get('home')!, /Waiting on you.*older clients.*feature\/api-compat.*HARBOR-8/);
  assert.match(visuals.get('loop')!, /Auto-answer.*legacy client fixture.*Needs you/);
  assert.match(visuals.get('context')!, /Received.*Awaiting check-in/);
  assert.match(visuals.get('sprint')!, /HARBOR-7.*Blocked by.*HARBOR-8.*error.message/);
  assert.match(visuals.get('health')!, /src\/errors.ts.*API v2.*code.*Mobile.*message/);
  assert.match(visuals.get('widgets')!, /feature\/api-compat/);
  assert.match(visuals.get('homeWidgets')!, /Billing.*Mobile.*Checkout/);
  const { tutorialsFor, homeWidgetLessons } = await import('../ui/src/views/tutorials');
  assert.equal(tutorialsFor('context')[0], tutorialsFor('decisions')[1]);
  assert.equal(homeWidgetLessons[0].path, 'Release blockers');
});

test('the local handbook matches the current page, a chosen topic and an unknown question', async () => {
  const { handbookAnswer } = await import('../src/core/guide-handbook');
  const switcher = handbookAnswer('How do I switch projects?', 'home');
  assert.equal(switcher.destination, 'projects');
  assert.match(switcher.answer, /All projects.*⌘K/);
  assert.match(handbookAnswer('How do I hide the sidebar?', 'home').answer, /Hover over the sidebar button.*click the button/);
  const focus = handbookAnswer('Can I focus on one thread?', 'overview');
  assert.equal(focus.destination, 'chats');
  assert.match(focus.answer, /Hide thread details[\s\S]+Back to restore/);
  assert.equal(handbookAnswer('What can I do here?','coord').destination,'coordinate');
  assert.equal(handbookAnswer('How do I change the theme?','home').destination,'settings');
  assert.equal(handbookAnswer('How do I make a workflow graph?', 'home').destination, 'coordinate');
  const shared = handbookAnswer('How do I share a decision between agents?', 'home');
  assert.equal(shared.destination, 'coordinate');
  assert.match(shared.answer, /Coordinate → Shared context/);
  assert.match(shared.answer, /Review reply/);
  assert.equal(handbookAnswer('How do I make a dashboard graph?', 'home').destination, 'widgets');
  assert.equal(handbookAnswer('What does this page do?', 'home','chats').destination,'chats');
  assert.deepEqual(handbookAnswer('What can Nethos do?', 'home').sources,['chats','coordinate','work','plan','widgets']);
  const unknown=handbookAnswer('underwater turbines','chats');
  assert.deepEqual(unknown.sources,[]);
  assert.equal(unknown.destination,undefined);
});

test('widget help separates designing an app from sharing source rows with a model', async () => {
  const { handbookAnswer, askGuideInstructions } = await import('../src/core/guide-handbook');
  const build = handbookAnswer('Can I build a custom HTML canvas app?', 'home');
  assert.equal(build.destination,'widgets');
  assert.match(build.answer,/Browse templates → Branch directory/);
  assert.match(build.answer,/Chart & HTML/);
  const question = 'What widget data can an LLM read and populate?';
  const data = handbookAnswer(question, 'home');
  assert.equal(data.destination,'widgets');
  assert.match(data.answer,/Inspect outgoing context/);
  assert.match(data.answer,/File snapshots have no model chat/);
  const input = guideInput({route:'claude-handoff',screen:'home',question});
  const result = await guideAnswer(input,{},'Manual',DEFAULT_SETTINGS.agent,new AbortController().signal);
  assert.match(result.brief!,/Inspect outgoing context/);
  assert.match(askGuideInstructions('How do I build an HTML widget?', 'ask'),/Branch directory/);
  const spec = readFileSync('ui/public/Nethos-Agent-Guide.md','utf8');
  for (const label of ['Branch directory','widget-canvas','Inspect outgoing context']) assert.ok(spec.includes(label));
});

test('model answers and local handoffs use and return the same handbook reference', async () => {
  const { HANDBOOK } = await import('../src/core/guide-handbook');
  for (const route of ['claude-handoff','codex-cli','anthropic-api']) {
    const input = guideInput({route,screen:'home',article:'settings',question:'How can I change the appearance?'});
    let context='';
    const result = await guideAnswer(input,{},'Manual',DEFAULT_SETTINGS.agent,new AbortController().signal,async(_agent,_system,prompt)=>{
      context=prompt;
      return {output:'{"answer":"Open Settings.","destination":"settings"}',provider:route,model:undefined};
    });
    assert.equal(result.sources[0],'settings');
    assert.ok((result.brief ?? context).includes(HANDBOOK.settings.caption));
    assert.ok((result.brief ?? context).includes(HANDBOOK.settings.steps[0]));
    assert.ok(!(result.brief ?? context).includes('data:image'));
  }
  assert.throws(()=>guideInput({route:'codex-cli',article:'../settings',question:'Help'}));
});

test('directions use the requested destination, real control labels and linked articles', async () => {
  const {handbookAnswer,articleText,askGuideReference,askGuideInstructions} = await import('../src/core/guide-handbook');
  for (const [question,topic,control] of [
    ['How do I get from Plan to my Claude usage?', 'usage', 'Reread snapshot'],
    ['How do I use the Release blockers widget?', 'widgets', 'Source data'],
    ['How can I share a widget with a teammate?', 'widgets', 'Copy configuration'],
    ['How do I copy a graph as an image?', 'widgets', 'Copy image'],
    ['How can I share this chart as an image?', 'widgets', 'Copy image'],
    ['How do I make a monthly commit chart?', 'widgets', 'Create preview'],
    ['How do I follow our Jira sprint?', 'plan', 'Browse epics, sprints & issues'],
    ['Can I select a Linear cycle?', 'plan', 'Browse cycles & issues'],
    ['How do I track a local Jira document?', 'plan', 'Browse Markdown files'],
    ['Where is the open tickets by feature view?', 'widgets', 'Breakdown'],
    ['How do I get guided setup?', 'coordinate', 'Apply to draft'],
    ['How can I change the review order?', 'chats', 'Review next'],
    ['What changed since my last review?', 'coordinate', 'Mark reviewed'],
    ['How do I verify a counterexample?', 'plan', 'Record manual result'],
    ['Where can I check whether both older and newer clients still work?', 'plan', 'Combined checks'],
    ['How can I ask about this chart?', 'widgets', 'Preview undo'],
    ['How do I change my widget colors?', 'widgets', 'Lagoon'],
    ['Where is my review checklist?', 'widgets', 'Hide reviewed'],
    ['Which branches conflict?', 'health', 'Review both branches'],
    ['Where are notification preferences?', 'notifications', 'In-app pop-ups'],
    ['How can I check my agents on my phone?', 'settings', 'Away access'],
    ['How do I play a tutorial?', 'home', 'Guide → Tutorials'],
    ['How do I replay the walkthrough?', 'settings', 'Take a walkthrough'],
    ['How do I set up a project loop?', 'coordinate', 'New loop'],
    ['What does Always ask me do in a loop?', 'coordinate', 'Changes to log retention periods'],
    ['What is the difference between a loop goal and a rule?', 'coordinate', 'How loops work'],
    ['Can I collect answers without sending?', 'coordinate', 'Only you can send'],
    ['How do I auto-answer a question?', 'coordinate', 'Start automatic replies'],
    ['Does Auto-answer match paraphrases?', 'coordinate', '90% (default)'],
    ['How does rule matching work?', 'coordinate', 'two reviews at 90% or higher'],
    ['Can I reply without a rule?', 'coordinate', 'Both count toward the 12 reviews'],
    ['Can the loop choose between options?', 'coordinate', 'Two reviews must each reach 90%'],
    ['How can I refine a rule?', 'coordinate', 'Saved rules → Use rule'],
    ['What happened overnight?', 'home', 'Activity → Needs you'],
  ] as const) {
    const result=handbookAnswer(question,'home');
    assert.equal(result.destination,topic);
    assert.ok(result.sources.includes(topic));
    assert.match(result.answer,/\*\*Where to go\*\*.*→/);
    assert.match(result.answer,/\n1\. /);
    assert.ok(result.answer.includes(control));
    assert.ok(articleText(topic).includes(control));
  }
  assert.equal(askGuideReference('How can I share a widget?', 'home'),'widgets');
  assert.equal(askGuideReference('Where can I see my Claude usage?', 'ask'),'usage');
  assert.equal(askGuideReference('How do I get from here to Threads?', 'home'),'chats');
  assert.equal(askGuideReference('How do I get from here to Chats?', 'home'),'chats');
  assert.match(handbookAnswer('How do I get from here to Threads?', 'home').answer, /Project → Threads/);
  assert.equal(askGuideReference('Which work can I merge next?', 'ask'),undefined);
  assert.equal(askGuideInstructions('How do I debug a flaky test?', 'ask'),'');
  assert.match(askGuideInstructions('How do I share a widget?', 'ask'),/Copy configuration/);
});

test('a model cannot attach an unrelated real destination to a guide answer', async () => {
  const input = guideInput({route:'codex-cli',screen:'home',question:'How do I import a widget?'});
  const result=await guideAnswer(input,{},'Local manual',DEFAULT_SETTINGS.agent,new AbortController().signal,async()=>({
    output:JSON.stringify({answer:'Review the widget configuration.',destination:'health'}),provider:'codex-cli',model:undefined,
  }));
  assert.deepEqual(result.sources,['widgets']);
  assert.equal(result.destination,undefined);
});

test('handbook paths distinguish view help, branch planning and sending a plan question',async()=>{
  const {handbookAnswer}=await import('../src/core/guide-handbook');
  const help=handbookAnswer('Where is help for merge order?', 'plan');
  assert.match(help.answer,/Plan → Merge order → Info/);
  assert.match(handbookAnswer('How do I set a merge order?', 'home').answer,/Set up plan/);
  const ask=handbookAnswer('How do I ask about this plan?', 'plan');
  assert.equal(ask.destination,'ask');
  assert.match(ask.answer,/Remove snapshot/);
});

test('the examples printed in the manual open the right task and give numbered local directions', async () => {
  const { handbookAnswer, guideTask } = await import('../src/core/guide-handbook');
  const manual = readFileSync('ui/public/Nethos-Manual.md', 'utf8');
  const questions = manual.split('| Try asking the guide |')[1].split('\n\n')[0].split('\n')
    .filter(line => line.startsWith('| ') && line.includes('?')).map(line => line.split('|')[1].trim());
  const expected = [
    ['home','Explore sample workspace'], ['home','Copy agent guide'], ['tools','Set up an agent'],
    ['home','Waiting on you'], ['coordinate','Shared context'], ['coordinate','Waiting for reply'],
    ['coordinate','AGENTS.md'], ['health','Branch overlap'], ['plan','Merge order'],
    ['usage','Refresh usage'], ['settings','Background checks'], ['plan','Watch or test two branches'],
    ['health','Review both branches'],
    ['widgets','Create preview'], ['widgets','Copy configuration'], ['notifications','Notification preferences'],
    ['settings','Away access'],
  ];
  assert.equal(questions.length,expected.length);
  questions.forEach((question,i) => {
    const [topic,control] = expected[i];
    const result = handbookAnswer(question,'chats');
    assert.equal(result.destination,topic,question);
    assert.ok(result.answer.includes(control),question + ' → ' + control);
    assert.match(result.answer,/\*\*Where to go\*\*.*→.*\n\n1\. /,question);
    const task = guideTask(question,result.destination);
    if (task) assert.ok(result.answer.includes(task.path),question);
  });
});

test('the agent guide, product overview and project questions have distinct destinations', async () => {
  const { handbookAnswer, guideTask, askGuideReference } = await import('../src/core/guide-handbook');
  const spec = readFileSync('ui/public/Nethos-Agent-Guide.md','utf8');
  assert.ok(spec.startsWith('# Nethos agent guide'));
  assert.match(spec,/my_context/);
  assert.match(spec,/Shared context/);
  for (const question of ['What is CrossOver?', 'Why would I use Nethos?']) {
    const result = handbookAnswer(question,'home');
    assert.match(result.answer,/Claude Code, Codex and Cursor/);
    assert.ok(result.sources.includes('coordinate'));
  }
  assert.equal(guideTask('How do I give this guide to an agent?')?.local,'agent');
  assert.equal(askGuideReference('How do I get from Plan to Shared context?','ask'),'coordinate');
  assert.equal(askGuideReference('Which branch should ship first?','ask'),undefined);
});

test('the optional handoff includes the matching instructions and leaves unrelated tasks out', async () => {
  const input = guideInput({route:'claude-handoff',screen:'home',question:'Why is my request still queued?'});
  const result = await guideAnswer(input,{},'Manual',DEFAULT_SETTINGS.agent,new AbortController().signal);
  assert.deepEqual(result.sources,['coordinate']);
  assert.match(result.brief!,/Shared context → Requests/);
  assert.match(result.brief!,/my_context/);
  assert.doesNotMatch(result.brief!,/Copy selected decisions for a repository|Apply to draft/);
});

test('offline help distinguishes Slack provider choice from direct tokens and forecast scope', async () => {
  const {handbookAnswer}=await import('../src/core/guide-handbook');
  const slack=handbookAnswer('Does Slack need a token?', 'home');
  assert.equal(slack.destination,'inbox');
  assert.match(slack.answer,/Only Direct Slack/);
  assert.match(slack.answer,/Preview read/);
  assert.match(handbookAnswer('How do I follow our Jira sprint?', 'plan').answer,/Track in Plan/);
});

test('Inbox help explains the reply boundary and optional context',async()=>{
  const {handbookAnswer}=await import('../src/core/guide-handbook');
  const reply=handbookAnswer('How do I draft a reply?', 'inbox');
  assert.equal(reply.destination,'inbox');
  assert.match(reply.answer,/Copy draft/);
  assert.match(reply.answer,/shared project brief/);
});

test('the project guide routes decisions, cleanup and branch inspection to their own views', async () => {
  const { articleText } = await import('../src/core/guide-handbook');
  const { tutorialsFor } = await import('../ui/src/views/tutorials');
  assert.match(articleText('work'),/Project → Branches/);
  assert.match(articleText('coordinate'),/Project loops/);
  assert.doesNotMatch(articleText('coordinate'),/Review queue/);
  assert.match(articleText('chats'),/Review next/);
  assert.match(articleText('overview'),/Merge conflicts above Project details/);
  assert.equal(tutorialsFor('threads')[0].path,'Needs you');
  assert.equal(tutorialsFor('timeline')[0].path,'History');
  assert.equal(tutorialsFor('decisions')[0].path,'History → Replies to questions');
  assert.equal(tutorialsFor('review')[0].path,'Inspect threads');
  assert.equal(tutorialsFor('merge')[1].path,'Merge order → Watch or test two branches');
  const loopLessons = tutorialsFor('loop').flatMap(item=>item.steps.map(step=>step[1]));
  for (const step of ['Example question','Needs you','Use rule','Allow replies based on the goal','How loops work'])
    assert.ok(loopLessons.includes(step),step);
});

test('goal help distinguishes the recommended shortcut from the option that preserves evidence', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { TutorialScene } = await import('../ui/src/views/TutorialScene');
  const { tutorialsFor, exampleId } = await import('../ui/src/views/tutorials');
  const lesson = tutorialsFor('loop').find(item => exampleId(item)==='goalReply')!;
  const scene = (step:number) => renderToStaticMarkup(TutorialScene({lesson,step}));
  assert.match(scene(0), /audit evidence for every retry/);
  assert.match(scene(1), /Summary only.*Recommended.*Local report/);
  assert.match(scene(2), /Codex chose B.*Record each retry/);
  assert.match(lesson.steps[2][3], /90%.*regardless of the rule setting.*Open thread/);
});

test('Sprint help explains the blocker without changing project scope or setup', async () => {
  const { handbookAnswer, askGuideReference } = await import('../src/core/guide-handbook');
  const { tutorialsFor, tutorialPath, preferredLesson } = await import('../ui/src/views/tutorials');
  const plan = tutorialsFor('plan');
  const sprint = plan[preferredLesson(plan,'sprint')];
  assert.equal(tutorialPath(sprint), 'Plan → Sprint');
  assert.equal(sprint, tutorialsFor('sprint')[0]);
  assert.match(sprint.steps[1][1], /Blocked by HARBOR-8/);
  assert.equal(sprint.steps[2][1], 'Back to HARBOR-7');
  for (const question of ['How do I filter sprint issues?', 'How do I see Jira comments?', 'Which Jira blockers are in progress?']) {
    const { answer } = handbookAnswer(question,'home');
    assert.match(answer,/Project → Plan → Sprint/);
    assert.match(answer,/Blocking others/);
    assert.match(answer,/five recent comments/);
    assert.doesNotMatch(answer,/Add source/);
  }
  assert.equal(askGuideReference('How can I follow our Jira sprint?', 'ask'), 'plan');
  assert.equal(askGuideReference('Which Jira blockers are in progress?', 'ask'), undefined);
});

test('guide paths match the Ask composer, Plan navigation and inline examples', async () => {
  const { HANDBOOK } = await import('../src/core/guide-handbook');
  const { tutorialsFor, tutorialPath, exampleId } = await import('../ui/src/views/tutorials');
  const ask = tutorialsFor('ask')[0];
  assert.equal(ask.steps[0][1], 'Whole project');
  assert.match(HANDBOOK.ask.steps[0], /Whole project.*Ask about branch/);
  assert.equal(tutorialsFor('branches')[0].steps[2][1], 'Ask about branch');
  for (const view of ['lanes', 'areas', 'graph'] as const) {
    const lesson = tutorialsFor(view)[0];
    assert.match(tutorialPath(lesson), /^Plan → Features or Sprint → /);
    assert.match(lesson.steps[0][3], /Planning lanes and dependencies/);
  }
  const info = tutorialsFor('home').find(item => exampleId(item) === 'help');
  assert.ok(info);
  assert.equal(tutorialPath(info), 'Project → Info → How it works');
});

test('Plan shortcuts open the section named by the guide even after using a different Plan tab', async () => {
  const {guideTask, guideTasks} = await import('../src/core/guide-handbook');
  for (const task of guideTasks.filter(t=>t.topic==='plan' && t.path.startsWith('Project → Plan → '))) {
    const section = task.path.split(' → ')[2];
    assert.equal(task.planMode, section==='Merge order' ? 'merge' : section==='Trackers' ? 'trackers' : 'roadmap',task.title);
  }
  assert.equal(guideTask('How can I auto-integrate my two branches?')?.planMode,'merge');
  assert.equal(guideTask('How do I follow a Linear cycle?')?.planMode,'trackers');
  assert.equal(guideTask('Where are the sprint blockers?')?.planMode,'roadmap');
  assert.equal(guideTask('Show me the merge history')?.planMode,undefined);
});

test('the guide distinguishes service discovery from grants, priority from merges, and history from conflicts', async () => {
  const { handbookAnswer } = await import('../src/core/guide-handbook');
  for (const [question,destination,control] of [
    ['How do I use the info icon?', 'home', 'Reference'],
    ['How can I find connected tools?', 'tools', 'Check again'],
    ['Where do I restore a thread?', 'chats', 'Stopped tracking'],
    ['How do I use Merge first?', 'chats', 'Clear priority'],
    ['Where is merge history?', 'health', 'View history'],
    ['How do I know a branch already merged?', 'work', 'Matching patches'],
    ['How do I compare conflicts with the base?', 'health', 'Plan → Merge order'],
  ] as const) {
    const answer = handbookAnswer(question,'home');
    assert.equal(answer.destination,destination,question);
    assert.ok(answer.answer.includes(control), question);
  }
});

test('handbook directions distinguish design input, saved data, sharing and chart checks', async () => {
  const { handbookAnswer } = await import('../src/core/guide-handbook');
  for (const [question, control] of [
    ['Use a screenshot to design a widget', 'Add screenshots'],
    ['How can I copy a widget as an image?', 'Copy image'],
    ['Import CSV into a widget', 'Open CSV or JSON'],
    ['Import a shared widget configuration from JSON', 'Copy configuration'],
    ['How do I audit this chart?', 'Audit this chart'],
    ['How do I set up scheduled refresh for a widget?', 'Widget settings → Refresh'],
    ['How do I remove a widget?', 'Manage widget → Remove from dashboard'],
  ]) {
    const reply = handbookAnswer(question, 'home');
    assert.equal(reply.destination, 'widgets', question);
    assert.ok(reply.answer.includes(control), question);
  }
});

test('guide separates Jira actions from browsing, and project checks from tool setup', async () => {
  const { handbookAnswer, askGuideReference } = await import('../src/core/guide-handbook');
  for (const question of ['Post a Jira comment', 'Move Jira to Done', 'Move a Jira issue from In progress to Done']) {
    const reply = handbookAnswer(question, 'plan');
    assert.equal(reply.destination, 'chats', question);
    assert.match(reply.answer, /Jira updates/);
    assert.match(reply.answer, /Stop tracking only/);
  }
  assert.match(handbookAnswer('Show Done issues in Jira', 'home').answer, /Plan → Sprint/);
  assert.equal(askGuideReference('How do I get from Plan to Branches?', 'home'), 'work');
  assert.equal(askGuideReference('How do I get from Plan to Work?', 'home'), 'work');
  for (const host of ['GitLab', 'GitHub']) {
    const reply = handbookAnswer('How do I refresh ' + host + ' connections?', 'tools');
    assert.equal(reply.destination, 'health');
    assert.match(reply.answer, /Refresh connections/);
  }
  assert.match(handbookAnswer('How can I compare conflicting branches?', 'home').answer, /Merge conflicts/);
});
