// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';
import { HARBOR_NIGHT } from '../sampleWorkflow';
import { BrandMark } from '../BrandMark';
import { Icon } from '../icons';
import type { HelpId } from './ViewHelp';
import { exampleId, type Tutorial } from './tutorials';

// Offline illustrations. No project IDs, live components or command callbacks.
function row(label: ReactNode, value: ReactNode, tone?: 'wait' | 'done') {
  return <div className="lesson-row"><span>{label}</span><span data-tone={tone}>{value}</span></div>;
}
function note(from: string, message: ReactNode) {
  return <div className="lesson-note"><span>{from}</span><div>{message}</div></div>;
}
function bars(values: [string, number][], max: number) {
  return <div className="lesson-bars">{values.map(([name, n]) =>
    <div key={name}><span>{name}</span><span><i style={{width: n / max * 100 + '%'}}/></span><b>{n}</b></div>
  )}</div>;
}
const blocked: [string, number][] = [['Billing',4],['Mobile',3],['Checkout',2]];
const api = <code>feature/api-compat</code>;
const mobile = <code>feature/mobile</code>;
const question = 'Should older clients keep the original error format?';
const decision = 'Keep error.message for older clients.';
const blocker = 'Confirm compatibility contract';

function service(name: string, label = name) {
  return <span className="lesson-service"><BrandMark name={name.toLowerCase()} size={15}/>{label}</span>;
}

function receipts() {
  return <>
    <div className="lesson-decision">Keep <code>error.message</code> for older clients.</div>
    {row(service('Codex', 'Codex · API'), 'Received', 'done')}
    {row(service('Claude', 'Claude · Mobile'), 'Awaiting check-in', 'wait')}
  </>;
}

function comparison() {
  return <div className="lesson-diff">
    <div><span>API v2</span><code>return &#123; code &#125;</code></div>
    <div><span>Mobile</span><code>return &#123; message &#125;</code></div>
  </div>;
}

function blockingStory() {
  return <>
    {row('HARBOR-7 · Roll out API v2', 'To do')}
    <div className="lesson-dependency">
      <div className="lesson-relation">Blocked by</div>
      {row('HARBOR-8 · ' + blocker, 'In progress', 'wait')}
      {note('Latest comment', <>Mobile still reads <code>error.message</code>. Keep it in the response.</>)}
    </div>
  </>;
}

// The info button answers the immediate question. Full step sequences live in the Guide.
export function HelpExample({ id }: { id: HelpId }) {
  switch (id) {
    case 'context': return receipts();
    case 'sprint': return blockingStory();
    case 'health': return <>
      {row(<code>src/errors.ts</code>, '1 conflict', 'wait')}
      {comparison()}
    </>;
    case 'home': return <>
      {row(service('Codex', 'Harbor · API migration'), 'Waiting on you', 'wait')}
      <div className="lesson-question">{question}</div>
      {row(api, 'HARBOR-8')}
    </>;
    case 'overview': return <>
      {row(service('Claude', 'Testing older clients'), 'Running')}
      {row(service('Codex', 'API compatibility'), 'Waiting for you', 'wait')}
      <div className="lesson-question">{question}</div>
    </>;
    case 'chats': return <>
      {row('Release API v2', 'Parent thread')}
      <div className="lesson-dependency">
        {row(service('Codex', 'API migration'), 'Needs you', 'wait')}
        {row(api, 'HARBOR-8')}
      </div>
    </>;
    case 'tools': return <>
      {row(service('Gmail'), 'Read through Codex')}
      {note('Subject contains “Harbor release”', 'Harbor release moved to Friday')}
    </>;
    case 'inbox': return <>
      {row(service('Slack', '#release'), 'Friday · 09:12')}
      {note('Sam', 'Can we ship before mobile signs off?')}
    </>;
    case 'ask': return <>
      {note('You · feature/api-compat', 'What still needs mobile sign-off?')}
      {note('Answer', 'Older clients still need the original error format.')}
      {row('Source', 'HARBOR-8 · Compatibility')}
    </>;
    case 'homeWidgets': return <>
      {row('Release blockers', '9 blocked', 'wait')}
      {bars(blocked, 4)}
    </>;
    case 'widgets': return <>
      {row(<><Icon name="search" size={13}/> api</>, '1 of 6 branches')}
      {row(api, '3 ahead of main')}
      {row('After the next scan', '4 ahead of main')}
    </>;
    case 'threads': return <>
      {row('API error format', '2 threads waiting', 'wait')}
      {row('Update migration guide', '1 thread waiting')}
    </>;
    case 'coordinate': return <>
      {note('Codex · API migration', question)}
      <div className="lesson-dependency">{row(service('Claude','Mobile rollout'), 'Needs this answer', 'wait')}</div>
    </>;
    case 'loop': return <>
      {row('API migration · 8 hours', 'Auto-answer')}
      {note('Which fixture covers older clients?', 'Use the legacy client fixture.')}
      {row('Change the API format?', 'Needs you', 'wait')}
    </>;
    case 'rules': return <>
      {row('When', 'Changing the API error format')}
      {row('Then', 'Ask before changing it')}
      {row('Automatic sending', 'Off')}
    </>;
    case 'workstreams': return <>
      {row('HARBOR-8 · Since your review', '09:45')}
      {row(service('Codex'), '2 new commits')}
      {row(service('Claude'), 'Client test passed', 'done')}
    </>;
    case 'review': return <>
      {row(service('Claude', 'Legacy client test'), 'Last active 12 days ago')}
      {row(<code>feature/legacy</code>, '1 unmerged commit', 'wait')}
    </>;
    case 'timeline': return <>
      {row('09:12 · Codex', 'Can we change the format?')}
      {row('09:26 · Claude', 'Mobile needs the old format.')}
      {row('09:40 · You', decision)}
    </>;
    case 'decisions': return <>
      {note('Sent to Codex · 09:40', decision)}
      {row('Also needed by', service('Claude', 'Mobile compatibility'))}
    </>;
    case 'plan': return <>
      {row(service('Jira','Roll out API v2'), 'Blocked', 'wait')}
      {row('HARBOR-8',blocker)}
      {row(service('Codex','API migration'), 'Needs your answer')}
    </>;
    case 'graph': return <>
      {row('API compatibility', 'HARBOR-8 · In progress')}
      <div className="lesson-dependency">{row('Mobile rollout', 'Waiting for API', 'wait')}</div>
    </>;
    case 'lanes': return <>{row('Now', 'API compatibility')}{row('Next', 'Mobile rollout')}{row('Later', 'Retire the client shim')}</>;
    case 'areas': return <>{row('Mobile · 2 features', '1 complete')}{bars([['Login',3],['Rollout',2]],3)}{row('Open ticket', 'HARBOR-7 · Roll out API v2')}</>;
    case 'merge': return <>{row(api, 'Merged', 'done')}{row('Pipeline on main', 'Running')}{row(mobile, 'On hold', 'wait')}</>;
    case 'forecast': return <>{row('Remaining tickets', 'Median finish')}{row('5 · Current scope', 'Dec 18')}{row('7 · Proposed scope', 'Dec 22')}</>;
    case 'trackers': return <>
      {row(service('Jira', 'Jira · Mobile board'), 'Follow active sprints')}
      {row('Sprint 14', 'Current')}{row('Sprint 15', 'After it starts and refreshes')}
    </>;
    case 'work': return <>{row('Target', <code>main</code>)}{row(api,'3 commits ahead')}{row(mobile,'Included','done')}</>;
    case 'branches': return <>
      {row(api, <code>41a7d02</code>)}
      <div className="lesson-dependency">{row(<code>integration/api</code>, 'Includes 41a7d02')}{row(<code>main</code>, 'Commit included','done')}</div>
    </>;
    case 'workThreads': return <>{row(service('Claude', 'Mobile compatibility'), 'harbor-mobile')}{row(<code>feature/legacy</code>, 'Waiting for mobile QA')}</>;
    case 'cleanup': return <>{row('harbor-mobile', 'Merged into main', 'done')}{row(<code>tests/legacy.ts</code>, 'Untracked', 'wait')}</>;
    default: {
      const missing: never = id;
      throw new Error('Missing help example for ' + missing);
    }
  }
}

export function TutorialScene({ lesson, step }: { lesson: Tutorial; step: number }) {
  const id = exampleId(lesson);
  const sample = lesson.steps[step][2];
  const frame = (start: ReactNode, middle: ReactNode, end: ReactNode) => [start, middle, end][step];
  switch (id) {
    case 'context': return frame(
      <>{note('Project goal', sample)}{row('Target', <code>main</code>)}</>,
      <>{note('You → Mobile compatibility', sample)}{note('Claude', <>The app reads <code>error.message</code>.</>)}</>,
      receipts(),
    );
    case 'sprint': return frame(
      <>{row('Sprint 14', '1 of 3 done')}{row('HARBOR-7 · Roll out API v2', '3 SP')}{row('Blocked by', 'HARBOR-8', 'wait')}</>,
      <>{row('HARBOR-8 · 2 SP', 'In progress')}{note(blocker, 'Mobile still reads error.message. Keep it in the response.')}</>,
      <>{row('HARBOR-7 · Roll out API v2', 'To do')}{note('HARBOR-8 · Blocker', sample)}</>,
    );
    case 'health': return frame(
      <>{row(api, '1 conflict', 'wait')}{row(mobile, 'Same file')}{row(<code>src/errors.ts</code>, 'Both edited')}</>,
      comparison(),
      <>{note('Proposed response', <code>return &#123; code, message &#125;</code>)}{row('Legacy client test', 'Not run', 'wait')}</>,
    );
    case 'home': return frame(
      <>{row('Harbor · Codex', 'Waiting on you', 'wait')}{note('API migration', question)}</>,
      <>{row('Codex', api)}{note('Mobile compatibility', 'Existing clients read error.message.')}</>,
      <>{note('You',sample)}{row('Codex','Received','done')}</>,
    );
    case 'projects': return frame(
      note('Project name',sample),
      <>{row('API','harbor-api')}{row('Mobile','harbor-mobile')}</>,
      <>{row('API compatibility migration','Codex')}{row('Mobile compatibility','Claude')}</>);
    case 'overview': return frame(
      <>{row('API migration · Codex','Waiting', 'wait')}{row('↳ Test older clients · Claude','Running')}</>,
      note('Waiting for you · Codex',question), <>{row('API migration',api)}{note('Codex',question)}</>);
    case 'chats': return frame(
      <>{row('Release API v2','Parent thread')}{row('↳ API compatibility migration','Needs you','wait')}</>,
      <>{row('Codex',api)}{note('Question',sample)}</>, note('Your reply to Codex',sample));
    case 'coordinate': return frame(
      note('Codex · API migration',question),
      note('You → Mobile compatibility','What does the mobile app expect?'),note('Claude · Mobile compatibility',sample));
    case 'threads': return frame(
      note('API compatibility migration',question),
      <>{row('Mobile rollout','Waiting','wait')}{row('Needs','API decision')}</>,
      <>{row('1 · API decision','Review next')}{row('2 · Mobile rollout','Depends on 1')}</>);
    case 'inbox': return frame(
      row('Slack','Read through Codex'),<>{row('#release','Selected')}{row('#release-notes','Excluded')}</>,
      note('#release · Sam',sample));
    case 'plan': return frame(
      row('Jira · Mobile board','Sprint 14'),
      <>{row('HARBOR-7 · Roll out API v2','Blocked','wait')}{row('↳ HARBOR-8',blocker)}</>,
      <>{row('1 · API',api)}{row('2 · Mobile',mobile)}</>);
    case 'work': case 'branches': return frame(
      <>{row(api,'3 ahead')}{row('Base','main')}</>,
      <>{row(<code>src/errors.ts</code>,'Keep message')}{row(<code>tests/legacy.ts</code>,'Test v1 response')}</>,
      id === 'work' ? note('Codex · API migration',question) : note('Ask · feature/api-compat',sample));
    case 'ask': return frame(row('Whole project → Branch',api),note('You',sample),
      <>{note('Answer','Mobile needs the old error format.')}{row('HARBOR-8',api)}</>);
    case 'widgets': return frame(
      <>{row('Branch directory','Ahead of main')}{row(api,3)}{row(mobile,2)}</>,
      <>{row(<><Icon name="search" size={14}/> api</>,'1 result')}{row(api,'3 ahead')}</>,
      <>{row('Overview · Branch directory','After a scan')}{row(api,'3 → 4 ahead')}{row(mobile,'2 ahead')}</>);
    case 'usage': return <>
      {row('Codex · Weekly',step === 2 ? 'Updated 09:15' : step ? 'Seen 09:10' : 'Account limit')}
      {bars([['Remaining %',step === 2 ? 36 : 38]],100)}{step > 0 && row('Resets','Friday · 09:00')}</>;
    case 'notifications': return frame(note('Harbor · 1 waiting',question),
      <>{row('In-app pop-ups','On')}{row('Mac alerts','Off')}</>,<>{row('In-app pop-ups','Off')}{row('Bell','1 question')}</>);
    case 'tools': return frame(row('Harbor','Gmail available'),row('Gmail · Read through','Codex'),
      note('Gmail · Subject contains “Harbor release”','Harbor release moved to Friday'));
    case 'settings': return <>
      {row('Appearance',step ? 'Dark' : 'System')}{row('Sky backdrop',step ? 'Off' : 'On')}{row('Glass',step === 2 ? 'Off' : 'On')}</>;
    case 'loop': return frame(
      note('Codex · API migration',sample),note('Your approved reply',sample),
      <>{row('API migration','8 hours')}{row('By meaning · 90%','Check fixture rule')}{row('Change the API?','Needs you','wait')}</>);
    case 'workstreams': return frame(note('HARBOR-8',blocker),<>{row(api,'Codex')}{row(mobile,'Claude')}</>,
      <>{row('Review point','09:45')}{row('New commits since review',0)}</>);
    case 'review': return frame(note('Claude · 12 days ago','Waiting for mobile QA.'),row(<code>feature/legacy</code>,sample,'wait'),
      note('Keep for review','The client fix is still outside main.'));
    case 'timeline': return frame(note('09:12 · Codex',question),
      note('09:26 · Claude','Older clients read error.message.'),note('09:40 · You',decision));
    case 'decisions': return frame(note('Sent replies · “mobile”','Mobile needs the original response.'),
      note('Decision to share',sample),row('Codex · 09:45','Received','done'));
    case 'rules': return frame(note('Release guidance','API compatibility'),
      <>{row('When','Changing the error format')}{row('Then','Ask first')}</>,
      <>{row('Draft with','Codex')}{row('Send automatically','Off')}</>);
    case 'lanes': return <>{row('API compatibility',step ? 'Now' : 'Next')}{row('Mobile rollout',step === 2 ? 'Next' : 'Later')}</>;
    case 'areas': return frame(<>{row('Mobile · Client rollout','2 of 3')}{row('Mobile · Login','Complete','done')}</>,
      bars([['Done',2],['Open',1]],3),note('HARBOR-7 · To do','Roll out API v2'));
    case 'graph': return frame(row('Mobile rollout','1 dependency'),note('Required first','API compatibility → Mobile rollout'),
      <>{row('HARBOR-7','Roll out API v2')}{row('↳ Needs HARBOR-8',blocker)}</>);
    case 'merge': return <>{row(api,['Candidate','First','Merged'][step])}{row(mobile,['Candidate','Second','Hold'][step])}
      {step === 2 && row('Pipeline on main','Running','wait')}</>;
    case 'forecast': return frame(bars([['API',2],['Mobile',3]],5),row('5 tickets · Median','Dec 18'),
      <>{row('5 tickets','Dec 18')}{row('7 tickets · Estimate','Dec 22')}</>);
    case 'trackers': return frame(note('Available sources',sample),row('Mobile · Sprint 14',sample),
      row('Follow active sprints','Harbor · Mobile'));
    case 'workThreads': return frame(<>{row('Mobile','Claude')}{row('API','Codex')}</>,
      row('harbor-mobile',<code>feature/legacy</code>),note('Claude',sample));
    case 'cleanup': return frame(row('harbor-mobile','1 change'),row(<code>tests/legacy.ts</code>,'Uncommitted','wait'),
      note('Keep this checkout','The test exists only in this folder.'));
    case 'overnight': return frame(<>{row('API migration','Codex')}{row('Mobile compatibility','Claude')}</>,
      note('Goal',sample),<>{row('2 threads','Collect answers · 8 hours')}{row('Automatic replies','Off')}</>);
    case 'reuse': return frame(note('1:14 AM · Claude',sample),
      note('Reply for future loops',sample),<>{row('Harbor','Saved rules')}{row('Legacy fixture','Use rule')}</>);
    case 'goalReply': return frame(
      note('Your goal',sample),
      <>{note('Claude · Retry tests',sample)}{row('A · Summary only','Recommended')}{row('B · Local report','One entry per retry')}</>,
      <>{note('Codex chose B',sample)}{row('Each retry is traceable','Two checks passed','done')}</>);
    case 'activity': return frame(
      <>{row(HARBOR_NIGHT[0].at+' · Claude','Reply confirmed','done')}{row(HARBOR_NIGHT[1].at+' · Codex','Needs you','wait')}</>,
      note('Codex · HARBOR-8',sample),
      <>{row('Contract test','Passed','done')}{note('Reply to Claude',sample)}</>);
    case 'delivery': return frame(row('Direct reply','Turn requested'),row('Next turn in Codex','Received · Working'),
      row('Check-in','Returned to agent'));
    case 'jiraUpdates': return frame(row('Jira · Direct connection',sample),
      note('Comment preview · HARBOR-8','Pipeline passed on feature/api-compat.'),
      <>{row('Milestone comments','On')}{row('Move to Done','Ask first')}</>);
    case 'preview': return frame(note('Completion check','Older clients still receive error.message.'),
      <>{row('Codex','API migration')}{row('Claude','Mobile compatibility')}</>,row('2 threads · Draft','Not started'));
    case 'help': return frame(row('Plan → Sprint',<Icon name="info" size={16}/>),row('HARBOR-7','Blocked by HARBOR-8','wait'),
      row('Sprint 14','To do · 1'));
    case 'priority': return frame(row(api,'→ main'),<>{row(api,'Merge first')}{row(mobile,'Hold merge','wait')}</>,
      row('Squash on main','Verify patch'));
    case 'canvas': return frame(bars(blocked,4),
      row('Billing · Sam','4 blocked','wait'),row('Source data','Sample · 9 blocked'));
    case 'commits': return frame(note('Widget request','Plot monthly commits on main.'),bars([['Jan',18],['Feb',24],['Mar',31]],31),
      <>{row('Branch','main')}{row('Refresh','When source data changes')}</>);
    case 'widgetData': return frame(note('Ask about this chart',sample),row('Rows shared','Status contains “blocked”'),
      bars(blocked,4));
    case 'studio': return frame(bars([['Mobile',14],['API',12]],14),
      <>{row('All branches','51 commits')}{row(mobile,14)}{row(api,12)}</>,row('Search · mobile','14 of 51 commits'));
    case 'jira': return frame(row('Harbor','HARBOR'),row('Mobile board','Sprint 14'),
      <>{row('Sprint 14','1 of 3 done')}{row('HARBOR-8','In progress')}</>);
    case 'linear': return frame(row('Harbor · Mobile','Track only'),row('Current cycle','Follow on refresh'),
      row('HBR-8','Mobile sign-off'));
    case 'markdown': return frame(row('main',<code>docs/plan.md</code>),
      <>{row('Tickets','plan.md')}{row('Design','design.md')}</>,row('3 tickets','13 points'));
    case 'integration': return frame(<>{row(api,'API v2')}{row(mobile,'Legacy support')}</>,
      row('Legacy client test','Passed locally','done'),row('Combined commit','CI pending','wait'));
    default: {
      const missing: never = id;
      throw new Error('Missing tutorial scene for ' + missing);
    }
  }
}
