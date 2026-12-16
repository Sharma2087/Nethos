// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {channelChoices,cleanScope,readConnected,readConversation} from '../src/core/follow/connected';
import type {ConnectedScope,FollowSource} from '../src/core/follow/types';

const source=(scope:ConnectedScope):FollowSource=>({id:'fixture',label:'Release',kind:'codex',enabled:false,lookbackDays:2,everyMin:30,binding:{scope,fingerprints:{}}});
const at=Date.now()-5000;

test('Slack reads one channel, preserves thread identity and rejects missing or mismatched evidence',async()=>{
  const src=source({service:'slack',channel:'C0123456',name:'release'});
  const ts=(at/1000).toFixed(6);
  const reply=((at+1000)/1000).toFixed(6);
  const result=await readConnected(src,at-1000,async(name,args)=>{
    assert.equal(name,'slack.slack_read_channel'); assert.equal(args.channel_id,'C0123456');
    return {messages:[{ts,latest_reply:reply,text:'Shipment\nFriday'}]};
  });
  assert.equal(result.items[0].at,at+1000);
  assert.equal(result.items[0].where,'#release');
  assert.equal(result.items[0].snippet,'Friday');
  assert.throws(()=>cleanScope({service:'slack',channel:'U1234567'}));
  await assert.rejects(readConnected(src,0,async()=>({messages:[{ts,channel_id:'C9999999'}]})));
  await assert.rejects(readConnected(src,0,async()=>({error:'not_in_channel'})));
  assert.equal((await readConnected(src,0,async()=>({messages:[]}))).items.length,0);
});

test('Gmail matches every field, Cc aliases and the first two lines. Only a matching header can trigger a body read',async()=>{
  const src=source({service:'gmail',rules:{from:'team',recipient:'release@example.invalid',subject:'SHIP',body:'Thursday',opening:'priority'}});
  const email={from_:'Team',cc:['release@example.invalid'],to:[],subject:'Ship it',id:'e1',email_ts:at};
  const seen:string[]=[];
  const result=await readConnected(src,0,async(name,args)=>{
    if(name==='gmail.get_profile')return {email_address:'one@example.invalid'};
    if(name==='gmail.search_emails')return {emails:[email,{...email,id:'e2'},{...email,id:'e3',cc:[]}]};
    assert.equal(name,'gmail.read_email');
    seen.push(String(args.message_id));
    const body=args.message_id==='e1'?'Hello\nPriority\nThursday':'Hello\nThursday\nPriority';
    return {payload:{mime_type:'text/plain',body:{data:Buffer.from(body).toString('base64url')}}};
  });
  assert.deepEqual(seen,['e1','e2']);
  assert.equal(result.items.length,1);
  assert.ok(!JSON.stringify(result.items).includes('Thursday'));
  assert.ok(!JSON.stringify(src).includes('one@example.invalid'));
  await assert.rejects(readConnected(src,0,async name=>{
    assert.equal(name,'gmail.get_profile');
    return {email_address:'two@example.invalid'};
  }),/account changed/);
});

test('Jira through Atlassian scopes the site and open sprints, fails on unrelated issues',async()=>{
  const src=source(cleanScope({service:'jira',site:'https://harbor.atlassian.net/browse/HBR-5',key:'hbr',currentSprint:true}));
  const result=await readConnected(src,0,async(name,args)=>{
    assert.equal(name,'atlassian.searchJiraIssuesUsingJql');
    assert.equal(args.cloudId,'harbor.atlassian.net');
    assert.match(String(args.jql),/project = "HBR".*openSprints/);
    return {issues:[{key:'HBR-5',fields:{updated:at,summary:'Walkthrough'}}]};
  });
  assert.equal(result.items[0].url,'https://harbor.atlassian.net/browse/HBR-5');
  await assert.rejects(readConnected(src,0,async()=>({issues:[{key:'OTHER-1'}]})));
  assert.throws(()=>cleanScope({service:'jira',site:'harbor.atlassian.net',key:'HBR OR OTHER'}));
});

test('Slack checks the selected workspace before requesting channel history',async()=>{
  const src=source(cleanScope({service:'slack',workspace:'T0000012',channel:'C0123456',name:'release'}));
  const ts=(at/1000).toFixed(6);
  const result=await readConnected(src,0,async(name)=>{
    if(name==='slack.slack_list_workspaces')return {teams:[{id:'T0000012',name:'Harbor'}]};
    return {messages:[{ts,text:'Ready'}]};
  });
  assert.equal(result.items[0].where,'Harbor · #release');
  await assert.rejects(readConnected(src,0,async(name)=>{
    assert.equal(name,'slack.slack_list_workspaces');
    return {teams:[{id:'T0000042',name:'Harbor'}]};
  }),/workspace is unavailable/);
  assert.throws(()=>cleanScope({service:'slack',channel:'C0123456',workspace:'other'}));
});

test('decoded Gmail content works in body rules and on demand, tied to the exact mailbox, message and conversation',async()=>{
  const src=source({service:'gmail',rules:{opening:'example'}});
  const email={id:'m1',thread_id:'t1',subject:'Delivery',email_ts:at};
  const part={...email,payload:{mime_type:'multipart/alternative',parts:[{mime_type:'text/html',body:{content:'<p>HTML</p>'}},{mime_type:'text/plain',body:{content:'An example\nFull text'}}]}};
  let requested=0;
  let account='team@example.invalid';
  let selected=part;
  const read=async(name:string,args:Record<string,unknown>)=>{
    if(name==='gmail.get_profile')return {email_address:account};
    if(name==='gmail.search_emails')return {emails:[email]};
    assert.equal(args.message_id,'m1');
    if(name==='gmail.read_email_thread') return {id:'t1',messages:[selected]};
    assert.equal(name,'gmail.read_email');
    requested++;
    return selected;
  };
  const {items}=await readConnected(src,0,read);
  assert.equal(items.length,1);
  assert.equal(items[0].messageId,'m1');
  assert.ok(!JSON.stringify(items).includes('Full text'));
  for(const thread of [false,true]) assert.equal((await readConversation(src,items[0],thread,read)).parts[0].text,'An example\nFull text');
  selected={...part,id:'m2'};
  await assert.rejects(readConversation(src,items[0],false,read),/different message/);
  await assert.rejects(readConversation(src,items[0],true,read),/exact message/);
  account='other@example.invalid';
  const before=requested;
  await assert.rejects(readConversation(src,items[0],false,read),/account changed/);
  assert.equal(requested,before);
});

test('the Slack reader only follows the saved channel and refuses unrelated threads',async()=>{
  const src=source({service:'slack',channel:'C0123456'});
  const ts=(at/1000).toFixed(6);
  const {items}=await readConnected(src,0,async()=>({messages:[{ts,text:'Root'}]}));
  const detail=await readConversation(src,items[0],true,async(name,args)=>{
    assert.equal(name,'slack.slack_read_thread');
    assert.equal(args.channel_id,'C0123456');
    assert.equal(args.message_ts,ts);
    return {messages:[{ts,text:'Root'},{ts:String(Number(ts)+1),thread_ts:ts,text:'A reply'}]};
  });
  assert.deepEqual(detail.parts.map(p=>p.text),['Root','A reply']);
  await assert.rejects(readConversation(src,items[0],true,async()=>({messages:[{ts,channel_id:'C0000022'}]})),/did not match/);
  await assert.rejects(readConversation(src,items[0],true,async()=>({messages:[{ts,thread_ts:'1111111111.000'}]})),/did not match/);
});

test('Codex Slack channel search handles formatted choices and distinguishes an empty list from failure',()=>{
  const title = '## Your Channels (showing 2, more results available)\n\n';
  const body = '### #release\n- **ID:** C0123456\n- **Type:** Public Channel\n- **Archived:** No\n\n' +
    '### #release-ops\n- **ID:** C0123457\n- **Type:** Private Channel\n- **Purpose:** Plan\n- **Archived:** No\n';
  assert.deepEqual(channelChoices({result:title+body},'rel').map(c=>c.name),['release','release-ops']);
  assert.deepEqual(channelChoices({result:"You are not a member of any channels starting with 'rel'."},'rel'),[]);
  assert.throws(()=>channelChoices({result:'Could not list channels'},'rel'));
  assert.throws(()=>channelChoices({result:title+body.replace('C0123456','unknown')},'rel'));
  assert.equal(channelChoices({channels:[{name:'release',id:'C1234567',team_id:'T0000012'}]},'rel','T0000013').length,0);
});

test('Codex Slack accepts verified transcripts and structured replies without treating quoted text as a second message',async()=>{
  const src=source({service:'slack',channel:'C0123456',name:'release'});
  const ts=(at/1000).toFixed(6);
  const header='Channel: #release (C0123456)\n\n';
  const body='=== Message from Kim (U0123456) at Dec 14 10:00 UTC === \nMessage TS: '+ts+'\n> Ready for review\n> Message TS: 1000000000.000001\n';
  const get=(messages:string)=>readConnected(src,0,async()=>({messages}));
  const {items}=await get(header+body);
  assert.equal(items.length,1);
  assert.equal(items[0].from,'Kim');
  assert.equal(items[0].title,'Ready for review');
  assert.equal(items[0].snippet,'Message TS: 1000000000.000001');
  assert.equal((await get(header)).items.length,0);
  await assert.rejects(get(header.replace('C0123456','C0000000')+body));
  await assert.rejects(get(header+'Unknown post format'));
  const data={schema_version:1,ok:true,channel_id:'C0123456',message_ts:ts,messages:[
    {ts,thread_ts:'',user:'U0123456',text:'Ready for review'},
    {ts:String(Number(ts)+1),thread_ts:ts,text:'Great'},
  ]};
  const thread=(changes:object)=>readConversation(src,items[0],true,async()=>({slack_data:{...data,...changes}}));
  assert.deepEqual((await thread({})).parts.map(p=>p.text),['Ready for review','Great']);
  for (const change of [{schema_version:2},{ok:false},{channel_id:'C0000000'},{message_ts:'1000000000.000001'}])
    await assert.rejects(thread(change),/did not match/);
});

test('Slack orders replies by thread activity and never attributes a reply to the original author',async()=>{
  const src=source({service:'slack',channel:'C0123456',name:'release'});
  const ts=(at/1000).toFixed(6);
  const latest=((at+1000)/1000).toFixed(6);
  const root={ts,latest_reply:latest,user_name:'Anna',text:'Original post'};
  const answer={ts:latest,thread_ts:ts,user_name:'Chris',text:'Latest reply'};
  for (const messages of [[root,answer],[answer,root]]) {
    const {items}=await readConnected(src,at+1,async()=>({messages}));
    assert.equal(items.length,1);
    assert.deepEqual([items[0].from,items[0].title,items[0].newerReply],['Chris','Latest reply',undefined]);
    assert.equal(items[0].id,'fixture:slack:C0123456:'+ts);
  }
  const cached=await readConnected(src,at+1,async()=>({messages:[root]}));
  assert.equal(cached.items[0].newerReply,true);
  assert.equal(cached.items[0].at,at+1000);
});

test('Gmail keeps the newest matching message per conversation and preserves identical subjects',async()=>{
  const src=source({service:'gmail',rules:{subject:'Release'}});
  const emails=[
    {subject:'Release',thread_id:'first',email_ts:at,id:'older'},
    {subject:'Release',thread_id:'second',email_ts:at+100,id:'other'},
    {subject:'Re: Release',threadId:'first',internalDate:String(at+200),id:'latest'},
    {subject:'Unrelated',threadId:'first',internalDate:String(at+300),id:'ignore'},
  ];
  const result=await readConnected(src,at-1,async name=>{
    if (name==='gmail.get_profile') return {emailAddress:'sample@example.invalid'};
    assert.equal(name,'gmail.search_emails');
    return {emails};
  });
  assert.deepEqual(result.items.map(i=>i.messageId),['latest','other']);
});
