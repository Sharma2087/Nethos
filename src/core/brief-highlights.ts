// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { BriefFact, BriefFactsInput } from './brief-facts';
import { requestState } from './coord/request-state';

export interface Highlight {
  index: number;
  label: string;
  text: string;
  source: string;
  reportedBy?: string;
  /** Priority for an agent report, not an independently verified check. */
  reportedIssue?: true;
  /** Home replaces these with decisions from the current, verified inbox. */
  pending?: true;
  excerpt?: true;
}

// Sanitize before extracting any text. Preserve the whole report locally so
// later qualifications are visible even beyond the model excerpt's cutoff.
export function cleanText(raw?: string) {
  if (!raw || raw.length > 40_000) return;
  const text = raw.replace(/[\x60]{3}[\s\S]*?(?:[\x60]{3}|$)/g, ' ')
    .replace(/\[([^\]]{1,100})\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+|(?:\/Users\/|\/home\/|\/private\/)\S+/gi, '…')
    .replace(/^\s*(?:#{1,6} |[-*] )/gm, '').replace(/\*\*|\x60/g,'')
    .replace(/\s+/g,' ').trim();
  if (!text || /<[^>]+>|(?:password|token|secret|api[-_ ]?key)\s*[:=]|bearer\s+\S+|(?:sk-|ghp_|glpat-)\S{8,}|-----BEGIN/i.test(text)) return;
  return text;
}

// Keep quoted exchanges in the opt-in model packet. The local handoff uses
// decisions, short qualified results and recorded state transitions only.
const toolName = (tool?:string) => tool ? tool[0].toUpperCase()+tool.slice(1) : 'An agent';
const sentence = (s:string) => /[.?!…]$/.test(s) ? s : s+'.';

function decisionPoint(question:string, live:boolean, tool:string) {
  if (question.length>125 || /…|[?].+|[.!]\s|^(?:yes|no|ok|thanks|hi)\b/i.test(question)) return;
  const q = question.trim().replace(/\?$/, '');
  const option = /^which (.{1,60}) should (?:I|we) (use|keep|run|choose|test|update|fix|review|retry|change|merge)$/i.exec(q);
  if (option) return sentence((live ? 'Decide which ' : tool+' asked which ')+option[1]+' to '+option[2]);
  const choice = q.replace(/^(?:should|shall|can|could|may) (?:I|we) /i,'')
    .replace(/^do you want (?:me|us) to /i,'');
  if (!choice || /\b(?:I|we|my|our|you|your)\b/i.test(choice)) return;
  if (choice!==q || /^(?:keep|use|run|add|wait|fix|update|retry|review|include|remove|move|change|archive|revert|split|merge|enable|disable|continue|preserve)\b/i.test(q)) {
    const verb=choice.replace(/^[A-Z](?=[a-z])/,c=>c.toLowerCase());
    return sentence((live ? 'Decide whether to ' : tool+' asked whether to ')+verb);
  }
  if (/^(which|what|when|where)\b/i.test(q) && !/\b(?:is|does|are|did|can|do|was)\b/i.test(q)) {
    const topic=q.replace(/^[A-Z]/,c=>c.toLowerCase());
    return sentence((live ? 'Decide ' : tool+' asked ')+topic);
  }
}

const tentative = /\b(?:if|unless|might|would|could|may|possibly|perhaps)\b/i;
const recovery = /\b(?:recovered|resolved|fixed|unblocked|pass(?:es|ed|ing)?|succeeded|successful(?:ly)?|green|no longer)\b/i;
const problem = /\b(?:fail(?:ed|s)?|(?:is|are) failing|blocked|time[ds]? out)\b|^blocker: (?!none\b|no blockers\b|n\/a\b)/i;

// A long reply may qualify its own claims later on. Never promote a clipped
// success, proposal or conversational opening to a completed result.
function reportedOutcome(text:string) {
  text = text.replace(/^(?:(?:yes,? I agree|thanks|sure|OK|I agree)[.!]\s+)+/i,'');
  // In long updates, surface one complete failure clause. Keep its condition,
  // avoid speculative claims, and never pick a fragment ending at the cutoff.
  const issue = /(?:^|[.,;:]\s+)(?:the )?((?:(?:CI|unit|integration|local|remote|staging|release|API) ){0,2}(?:jobs?|tests?|pipelines?|builds?|checks?|requests?|deployments?) (?:time[ds]? out|fail(?:s|ed)?|are blocked|is blocked)\b[^.,;:…?!]{0,80})(?:[.,;]|$)/i.exec(text);
  if (text.length>138 && issue && !tentative.test(text) && !recovery.test(text) && !/…|\b(?:but|except|retry|retried)\b/i.test(text)) {
    const clause=issue[1].trim();
    return sentence(clause.charAt(0).toUpperCase()+clause.slice(1));
  }
  if (text.length>138 || /\b(?:i|we|me|you|my|your|our)\b|[?…]|^(?:yes|no[,.!]|sure|ok|thanks|here)\b/i.test(text)) return;
  if (problem.test(text) || /\b(?:pass(?:ed)?|pending|fixed|resolved|skipped|still waiting|unverified|not run)\b/i.test(text)) return sentence(text);
}

// Only rank complete, sanitized outcomes from the latest turn. Keep their
// wording intact, even when an explicit recovery cancels the priority.
function reportsIssue(outcome:string) {
  const negated = /\b(?:no|none|nothing|never|not|zero|0)\b|n['’]t\b/i;
  const clauses = outcome.toLowerCase().split(/[.,;!] (?:but |then |and )?| (?:but|then|and) /);
  // Keep qualifiers such as "integration" in the subject. The environment
  // can also follow the verb ("tests failed in staging", "passed locally").
  const environment = (s:string) => s.match(/\b(?:local(?:ly)?|remote(?:ly)?|staging|production|prod|qa|ci)\b/g)
    ?.map(word=>word.replace(/ly$/,'')).join(' ');
  const subject = (s:string,where?:string) => {
    const words = s.split(/\s+/).filter(w=>w &&
      !/^(?:the|a|an|is|are|was|were|has|have|now|still|since|finally|currently)$/.test(w));
    if (words.length>1 && words[0]===where) words.shift();
    return words.join(' ');
  };
  return clauses.some((clause,i)=>{
    const issue = problem.exec(clause);
    if (!issue || tentative.test(clause)) return false;
    const before = clause.slice(0,issue.index);
    if (negated.test(before) || /\b(?:previously|fixed|resolved|retry of)\b/.test(before)) return false;
    const failedIn = environment(clause);
    const failed = subject(before,failedIn);
    return !clauses.slice(i).some((part,j)=>{
      const tail = j===0 ? part.slice(issue.index+issue[0].length) : part;
      const fix = recovery.exec(tail);
      if (!fix) return false;
      const lead = tail.slice(0,fix.index);
      if (negated.test(lead) || tentative.test(lead) || /\buntil\b/.test(lead)) return false;
      const recoveredIn = environment(tail);
      if (recoveredIn && recoveredIn!==failedIn) return false;
      const target = subject(lead,recoveredIn);
      // A bare retry cannot clear an earlier failure across another result.
      if (!target || /^(?:it|issue|problem|retry|retried|rerun|re-run|blocker)$/.test(target)) return j<=1;
      return target===failed && failedIn===recoveredIn;
    });
  });
}

function activityPoint(f:BriefFact,state:string) {
  const tool=toolName(f.tool);
  // Keep the exact ref on the source link, out of the sentence for generated names.
  const generated=/^(?:claude|codex)\/([a-z0-9]+(?:-[a-z0-9]+){1,9})-[a-f0-9]{6,8}$/i.exec(f.branch ?? '');
  const topic=generated?.[1].replace(/-/g,' ').replace(/\bmr (\d+)\b/gi,'MR $1');
  const branch=topic && topic.length<=50 ? ' on “'+topic+'”' :
    f.branch && /^[\w./-]{1,36}$/.test(f.branch) ? ' on '+f.branch : '';
  switch (state) {
    case 'Work resumed': return tool+' resumed work'+branch+'.';
    case 'Stopped mid-turn': return tool+' stopped mid-turn'+branch+'.';
    case 'Approval prompt closed': return 'An approval prompt closed in '+tool+'.';
    case 'Requested approval': return tool+' requested approval'+branch+'.';
    case 'Asked a question': return tool+' asked a question'+branch+'.';
    case 'Possible question': return 'Possible question from '+tool+branch+'.';
    case 'Message queued': return 'A message was queued for '+tool+'.';
    case 'Message delivered': return tool+' received a message.';
    case 'Turn requested': return 'A new turn was requested in '+tool+'.';
    case 'Reply recorded': return 'A reply was recorded in '+tool+'.';
    case 'Turn finished': return tool+' finished a turn'+branch+'.';
    case 'Agent replied': return tool+' replied'+branch+'.';
    default: return tool+' was active'+branch+'.';
  }
}

export function briefHighlights(facts: BriefFact[], {threads,events}: Pick<BriefFactsInput,'threads'|'events'>,
    from: number, until: number, now: number) {
  const excerpts: Highlight[] = [];
  const lookup = new Map(threads.map(t=>[t.id,t]));
  const picks = new Map<string,Highlight>();
  const issues: Highlight[] = [], reports: Highlight[] = [];
  const seen = new Set<string>();
  const activity: {index:number; state:string}[] = [];
  const merges = facts.filter(f=>f.kind==='merge');
  const receipts = facts.filter(f=>f.kind==='loop' && f.title==='Loop reply confirmed');
  for (const [index,f] of facts.entries()) {
    const pick = (key:string, label:string, text:string, source='Open thread', pending=false) => {
      if (!picks.has(key)) picks.set(key,{index,label,text,source,...(pending ? {pending:true} : {})});
    };
    if (f.kind === 'thread' && f.thread) {
      if (seen.has(f.thread)) continue;
      seen.add(f.thread);
      const t = lookup.get(f.thread);
      if (t && t.tool !== f.tool) continue;
      const inTurn = (at?:number) => at !== undefined && at >= from && at < until &&
        new Date(f.at).toDateString() === new Date(at).toDateString();
      const state = f.detail?.split(' → ').at(-1) ?? '';
      const asked = t && (state === 'Asked a question' || state === 'Requested approval')
        && inTurn(t.since) && requestState(t,now) === 'confirmed';
      const answer = t && inTurn(t.replyAt) && (t.lastAskAt ?? 0) <= t.replyAt! &&
        (state === 'Agent replied' || state === 'Turn finished') && !t.exchangeTruncated;
      const event = f.observed && events.find(e=>e.threadId===f.thread && e.at===f.at && (!e.tool || e.tool===f.tool) &&
        (state==='Asked a question' && e.kind==='asked' || state==='Reply recorded' && e.kind==='answered'));
      const recorded = event && (event.kind==='asked' ? /^“[^”]*” asked: (.+)$/ : /^Reply seen in “[^”]*”: (.+)$/).exec(event.text)?.[1];
      const text = cleanText(asked ? t.question?.text || t.waiting : answer ? t.reply : recorded || undefined);
      const question = !!asked || state==='Asked a question';
      if (text && excerpts.length<8) excerpts.push({index,label:question ? 'Question' : state==='Reply recorded' ? 'Reply' : 'Report',
        text:text.length<=220 ? text : text.slice(0,217).replace(/\s+\S*$/, '')+'…',source:f.title,excerpt:true});
      const decision = question && text && decisionPoint(text,!!asked,toolName(f.tool));
      const outcome = !question && answer && text && reportedOutcome(text);
      if (decision) pick(asked ? 'decision' : 'question','Decision',decision,'Open thread',!!asked);
      else if (outcome) {
        const report={index,label:'Report',reportedBy:toolName(f.tool),text:outcome,source:'Open thread'};
        if (reportsIssue(outcome)) issues.push({...report,reportedIssue:true});
        else reports.push(report);
      } else if (state==='Stopped mid-turn') pick('stop','Interrupted',activityPoint(f,state));
      else if (state==='Work resumed') pick('resumed','Resumed',activityPoint(f,state));
      else if (state==='Requested approval' || question) pick(asked ? 'prompt' : 'question','Decision',activityPoint(f,state),'Open thread',!!asked);
      else activity.push({index,state});
    } else if (f.kind === 'loop') {
      const held = /unconfirmed|failed|left the decision/.test(f.title);
      const count = f.title==='Loop reply confirmed' && receipts.length>1;
      const text = count ? receipts.length+' loop replies were confirmed.' :
        f.title==='Loop reply confirmed' ? toolName(f.tool)+' received a loop reply.' : sentence(f.title);
      if (count && !picks.has('loop')) picks.set('loop',{index:-1,label:'Loop',text,source:''});
      else pick(held ? 'held' : 'loop','Loop',text,f.thread ? 'Open thread' : 'View loop');
    } else if (f.kind==='merge') {
      if (picks.has('merge')) continue;
      const multiple = merges.length>1;
      const requests = multiple && merges.every(m=>m.title.startsWith('Merged !'));
      const ids = requests ? merges.slice(0,3).reverse().map(m=>m.title.split(' ')[1]) : [];
      const text = !multiple ? f.title : requests && merges.length<=3 ? 'Merge requests '+new Intl.ListFormat('en').format(ids)+' landed'
        : requests ? merges.length+' merge requests landed' : merges.length+' merge commits were recorded';
      pick('merge','Merged',sentence(text),'View history');
    } else if (f.kind==='plan') {
      pick('plan','Merge order',sentence(f.title+(f.branch ? ' on '+f.branch : '')),'Check order');
    } else if (f.kind==='progress') {
      const text=f.title==='1 ticket marked done' && f.detail ? f.detail+' was marked done' : f.title+(f.detail ? ' · '+f.detail : '');
      pick('progress','Progress',sentence(text),'View plan');
    }
  }
  const selected = (...keys:string[]) => keys.flatMap(k=>picks.get(k) ?? []);
  const rows = [...selected('decision','prompt','held','stop'),...issues,
    ...selected('merge','plan','progress','loop','resumed'),...reports,...selected('question')].slice(0,3);
  if (activity.length && rows.length<3) {
    const {index,state}=activity[0];
    if (activity.length===1) rows.push({index,label:'Activity',text:activityPoint(facts[index],state),source:'Open thread'});
    else {
      const tools = [...new Set(activity.map(a=>toolName(facts[a.index].tool)))];
      const agents = new Intl.ListFormat('en').format(tools);
      const count = activity.length;
      const finished = activity.filter(a=>a.state==='Turn finished').length;
      const text = activity.every(a=>a.state==='Possible question') ? 'Possible questions in '+count+' replies from '+agents+'.' :
        finished===count ? agents+' finished turns in '+count+' threads.' :
        'Updates in '+count+' threads from '+agents+'.'+
        (finished ? ' '+finished+(finished===1?' turn ended.':' turns ended.') : '');
      rows.push({index:-1,label:'Activity',text,source:''});
    }
  }
  return {rows,excerpts};
}
