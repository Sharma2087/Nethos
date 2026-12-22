// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ActivityFilter } from './activity';

const quantities = [
  'one', 'two', 'three', 'four', 'five', 'six', 'seven',
  'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen',
];
const range = new RegExp(
  '\\b(?:(?:for|over|in|during) )?(?:the )?(?:(last|past|previous) )?' +
  '(?:(\\d+|' + quantities.join('|') + ') )?(days?|weeks?|today)\\b', 'gi',
);
const cadence = /\b(?:per day|by day|each day|every day|daily|day by day|over time|a day)\b/gi;
const frequency = /\b(?:how (?:many|often|frequently)|number|counts?|frequency|graphs?|charts?|plots?|trends?|volume|activity|histogram|per day|by day|each day|every day|daily|over time|weekly|monthly|hourly)\b/i;
const boundary = '\u0001';
const periodHint = 'Choose a rolling range of 1 to 90 days for daily counts.';
const filterHint = 'Review the filters. Use one sender, one recipient and one subject phrase.';
const channelHint = 'Choose one Slack channel to count messages per day.';

// Only identify a proposed read. Names, addresses and subject text must never
// decide the host or turn a chart request into a query in the host's language.
function interpret(ask: string): { filter: ActivityFilter; question?: string } | undefined {
  if (!ask || ask.length > 4096 || /[\u0001\uE000\uE001]/.test(ask)) return;
  const literals: string[] = [];
  // Protect quoted values and addresses before looking for keywords. A subject
  // such as “To Slack from Outlook” is one phrase, not three providers.
  let text = ask.trim().replace(/[“”]/g,'"').replace(/[‘’]/g,"'").replace(/\s+/g,' ')
    .replace(/"([^"]*)"|(?<!\w)'([^']*)'(?!\w)|[\w.%+'-]+@[\w.-]*[\w-]/g,
      (all, double, single) => '\uE000' + (literals.push(double ?? single ?? all) - 1) + '\uE001')
    .replace(/\bhow (often|frequently) (?:does|did) (.{1,100}?) e-?mail me\b/i, 'how $1 email from $2');
  const unmask = (value: string) => value.replace(/\uE000(\d+)\uE001/g, (_, i) => literals[Number(i)]);
  const gmail = /\b(?:g-?mail|e-?mails?|mail)\b/i.test(text);
  const slack = /\bslack\b/i.test(text);
  if (gmail === slack || /\b(?:outlook|microsoft 365|m365|teams|yahoo mail|proton ?mail|icloud mail|apple mail|exchange|discord)\b/i.test(text)) return;
  if (/\b(?:branches?|commits?|issues?|tickets?|tasks?|threads?|pull requests?|merge requests?|prs?|mrs?|story points?|code reviews?|api|tests?)\b/i.test(text)) return;
  const compare=/\b(?:compare|compared|comparison|versus|vs|week over week)\b/i.test(text);
  if (!compare && !frequency.test(text) && !(/\b(?:show|track|monitor|display)\b/i.test(text) && /\b(?:from|to|sender|recipient|subject|channel)\b|#\w/i.test(text))) return;

  const filter: ActivityFilter = { service: slack ? 'slack' : 'gmail', days: 14 };
  if (compare) {
    filter.compare=true;
    filter.days=7;
    text=text.replace(/\b(\d+)-(?=day|week)/gi,'$1 ')
      .replace(/\b(?:(?:compared )?(?:to|with)|versus|vs\.?) (?:the )?(?:previous|prior) (?:one|period)\b/gi,boundary);
  }
  let question: string | undefined;
  const needsReview = slack ? channelHint : filterHint;
  if (/\b(?:without|except|excluding|exclude|ignore|not|no|never|or|nor|minus|don't|isn't|isnt|other than|rather than)\b|-(?:from|to|subject):/i.test(text))
    question = 'This chart counts messages matching all the fields. Check any exclusions or alternatives.';
  if (/\b(?:cc|bcc|body|attachments?|unread|starred|read receipts?|labels?|repl(?:y|ies)|reactions?|mentions?|keywords?|matching|tagged|marked|about|before|after|starts? with|ends? with|exactly|in:|is:|has:)\b/i.test(text) ||
      (slack && /\b(?:contains?|containing|including|with)\b/i.test(text)))
    question ??= slack ? 'This chart counts channel posts. Review the channel and optional sender.' : filterHint;
  if (/\b(?:weekly|monthly|hourly|yearly|yesterday|tomorrow|since|until|between|weekdays?|weekends?|months?|hours?|years?|all time|recently|quarters?|fortnight)\b|\d{4}-\d\d-\d\d|[-.]\d+ (?:days?|weeks?)\b/i.test(text) ||
      /\b(?:mon|tues|wednes|thurs|fri|satur|sun)days?\b/i.test(text))
    question ??= periodHint;
  let ranged = false;
  text = text.replace(cadence, boundary).replace(range, (_, recent, quantity, unit) => {
    const n = quantity ? Number(quantity) || quantities.indexOf(quantity.toLowerCase()) + 1 : 1;
    const days = n * (/^week/i.test(unit) ? 7 : 1);
    const unspecified = !quantity && !(recent && /^(?:day|week)$/i.test(unit)) && !/^today$/i.test(unit);
    if (ranged || unspecified || days < 1 || days > 90)
      question ??= periodHint;
    else filter.days = days;
    ranged = true;
    return boundary;
  })
    .replace(/\b(?:sent|posted|written) by /gi, 'from ')
    .replace(/(?:\bwith |\bcontaining )?(\uE000\d+\uE001) in (?:the )?subject(?: line)?\b/gi, 'subject $1')
    .replace(/\b(?:from|using|in|via|through|on)\s+(?:my |our |the )?(?:gmail|slack|codex|claude(?: code)?)\b/gi, boundary)
    .replace(/\b(?:as|in)\s+(?:a )?(?:(?:line|bar) )?(?:graph|plot|chart)\b/gi, boundary)
    .replace(/\bto (?=show|see|know|track|count|find|graph|plot|display)\b/gi, '');
  if (slack) {
    text = text.replace(/\bby @/gi, 'from @');
    text = text.replace(/(?:\b(?:in|on|to|from|for)\s+)?(?:the\s+)?(?:channel\s*:?\s*)?(?:#([\w.-]+)|\b([CG][A-Z0-9]{6,})\b)|\b(?:in |on |from )?(?:the )?channel\s*:?\s+([\w.-]+)/g,
      (_, hash, id, named) => {
        if (filter.channel || (named && /^(?:messages?|posts?|activity|counts?|by|from|in|is|named|called)$/i.test(named)))
          question ??= channelHint;
        else filter.channel = String(hash || id || named).replace(/\.$/,'');
        return boundary;
      });
    if (!filter.channel) question ??= channelHint;
  }

  const markers = [...text.matchAll(/\b(?:(?:sent |addressed |delivered )?(to)|(?:sent |received |coming )?(from)|(?:with |whose |where |having )?(?:the )?(subject)(?: line)?|(?:the )?(sender|recipient))\b\s*(?:(?:contains?|containing|includes?|including|is|like|of)\b\s*)?[:=]?\s*/gi)];
  const remaining = text.slice(0, markers[0]?.index);
  if (/\b(?:with|containing|contains?|by|(?:e-?mails?|messages?|mail) for|including|includes?|sent|where|only|unanswered|inbox|drafts?)\b/i.test(remaining))
    question ??= needsReview;
  for (const [index, match] of markers.entries()) {
    const field = match[1] ? 'to' : match[2] ? 'from' : match[3] ? 'subject' : match[4].toLowerCase() === 'sender' ? 'from' : 'to';
    const raw = text.slice(match.index! + match[0].length, markers[index+1]?.index).split(boundary,1)[0]
      .replace(/[\s,?.!]+$/,'').replace(/\s+(?:and|with|for|during|over|in|on|where|the)$/i,'').trim();
    if (slack && field !== 'from') { question ??= channelHint; continue; }
    const clean = field === 'to' ? raw.replace(/^(?:the )?(?:DL|distribution (?:list|group)|mailing list)\s*:?\s+/i,'').replace(/^(?:the )?(.+?)\s+(?:DL|distribution list|mailing list)$/i,'$1') :
      slack ? raw.replace(/^@/,'') : raw;
    const value = field === 'subject' ? unmask(clean).trim() :
      unmask(clean).replace(/^[^@<>]*<([^<>]+@[^<>]+)>$/,'$1').trim();
    const unclearPerson = field !== 'subject' &&
      (/^(?:me|you|this|any|everyone|someone|that|my|a|the|all|him|her|them|DL)\b/i.test(clean) ||
        /\b(?:where|with|contains?|containing|did|do|including|whose)\b/i.test(clean) ||
        (value.includes('@') && !slack && !/^[^\s@]+@[^\s@]+$/.test(value)));
    if (filter[field] || !value || value.length > 200 || /[",;]|\b(?:and|or)\b/i.test(raw) || unclearPerson) {
      question ??= needsReview;
      continue;
    }
    filter[field] = value;
  }
  for (const literal of literals) {
    if (!literal || ![filter.from, filter.to, filter.subject].some(v => v?.includes(literal))) question ??= needsReview;
  }
  return { filter, question };
}

export function parseActivityIntent(ask: string): ActivityFilter | undefined {
  return interpret(ask)?.filter;
}

export function activityClarification(ask: string, filter: ActivityFilter): string | undefined {
  if (filter.service === 'slack' && !filter.channel) return channelHint;
  return interpret(ask)?.question;
}
