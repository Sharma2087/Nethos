// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api';
import { GUIDE_TOPICS, isGuideTopic, type GuideTopic } from '../../../src/core/guide-topics';
import type { GuidePrefs, GuideRoute, GuideScreen } from '../../../src/core/desktop-guide';
import ReactMarkdown from 'react-markdown';
import { WelcomeTour } from './WelcomeTour';
import type { PlanMode } from './Plan';
import type { ViewSection } from './ViewHelp';
import { GuideHandbook } from './GuideHandbook';
import { HANDBOOK, handbookAnswer, handbookPaths, handbookSources, guideTask, pageTopic } from '../../../src/core/guide-handbook';
import { Icon } from '../icons';
import { GuideBot } from '../GuideBot';
import './welcome-guide.css';

type Mode = 'idle' | 'tour' | 'panel' | 'handbook' | 'tutorials';
export type GuideRequest = { seq: number; kind: 'tour' | 'enable' | 'settings-help' };
interface Props {
  dock: HTMLElement | null;
  request?: GuideRequest;
  section?: ViewSection;
  context: GuideScreen;
  projects: { id: string; name: string }[];
  blocked: boolean;
  explore: () => void;
  navigate: (topic: GuideTopic, pid?: string, planMode?: PlanMode) => void;
}

const providers: Record<GuideRoute,string> = { 'claude-handoff':'Claude Code · copy brief', 'anthropic-api':'Claude · API key', 'codex-cli':'GPT · Codex' };
const nextStop: Partial<Record<GuideTopic, GuideTopic>> = { projects:'chats', chats:'coordinate', coordinate:'ask', ask:'widgets' };
const projectTopic = (id: GuideTopic) => !['projects','tools','home','settings','usage','notifications','widgets'].includes(id);
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n,max));

function focusLauncher(launcher: HTMLElement | null) {
  const button = launcher?.getClientRects().length ? launcher : document.querySelector<HTMLElement>('.side-toggle');
  button?.focus({preventScroll:true});
}

/** Keep the card next to the control even when the window, content or sidebar changes size. */
function usePlacement(active: boolean, origin: HTMLElement | null, card: HTMLElement | null) {
  const [position,setPosition] = useState({ left: 12, top: 80, edge: 'left', offset: 20 });
  useLayoutEffect(() => {
    if (!active || !origin || !card) return;
    // A temporary sidebar can close as the pointer travels to the guide.
    // Keep the card where it opened, even after its launcher leaves the layout.
    let lastAnchor: DOMRect | undefined;
    const update = () => {
      if (origin.getClientRects().length) lastAnchor=origin.getBoundingClientRect();
      const a=lastAnchor ?? document.querySelector('.side-toggle')?.getBoundingClientRect();
      if (!a) return;
      const b=card.getBoundingClientRect(), pad=12;
      const right=a.right+pad+b.width <= innerWidth-pad;
      const fitsLeft=a.left-pad-b.width >= pad;
      const beside=right || fitsLeft;
      const below=a.bottom+pad+b.height <= innerHeight-pad;
      const left=clamp(right ? a.right+pad : fitsLeft ? a.left-pad-b.width : a.left, pad, innerWidth-b.width-pad);
      const top=clamp(beside ? a.top : below ? a.bottom+pad : a.top-b.height-pad,pad,innerHeight-b.height-pad);
      const edge = right ? 'left' : fitsLeft ? 'right' : below ? 'top' : 'bottom';
      const offset = beside ? clamp(a.top + a.height / 2 - top, 14, b.height - 14) : clamp(a.left + a.width / 2 - left, 14, b.width - 14);
      setPosition(old => old.left === left && old.top === top && old.edge === edge && old.offset === offset ? old : { left, top, edge, offset });
    };
    const ro=new ResizeObserver(update);
    ro.observe(origin); ro.observe(card); update();
    window.addEventListener('resize',update); window.addEventListener('scroll',update,true);
    return () => { ro.disconnect(); window.removeEventListener('resize',update); window.removeEventListener('scroll',update,true); };
  },[active,origin,card]);
  return position;
}

// The only input is the reference shipped with this build. Never attach the current screen or session.
function AgentGuide() {
  const [text, setText] = useState('');
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState('');
  const preview = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetch('./Nethos-Agent-Guide.md', { signal: controller.signal, redirect: 'error' })
      .then(async response => {
        const content = await response.text();
        if (!response.ok || !content.startsWith('# Nethos agent guide')) throw new Error();
        if (!controller.signal.aborted) setText(content);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setMessage('Copied. Paste it into your agent’s chat, then ask your question.');
    } catch {
      preview.current?.select();
      setMessage('Use Command-C to copy the selected guide.');
    }
  }
  return <div className="guide-brief guide-reference-copy">
    <p>Give a coding agent the steps to use Nethos. This guide contains no project names, chats or account data from your Mac.</p>
    {failed ? <p role="alert">The guide file is missing or unreadable. Rebuild or reinstall Nethos.</p> :
      text ? <>
        <textarea ref={preview} readOnly aria-label="Agent guide preview" value={text} />
        <button className="btn small primary" onClick={copy}>Copy agent guide</button>
        <small role="status">{message || 'Copies Markdown to your clipboard. Nothing is sent.'}</small>
      </> : <p role="status">Opening the local guide…</p>}
  </div>;
}

export function DesktopGuide({ dock, request, section, context, projects, blocked, explore, navigate }: Props) {
  const [prefs,setPrefs] = useState<GuidePrefs>({seen:false,enabled:true});
  const [mode,setMode] = useState<Mode>('idle');
  const [pane,setPane] = useState<'menu'|'ask'|'agent'>('menu');
  const [article,setArticle] = useState<GuideTopic>('home');
  const [returnToPanel,setReturnToPanel] = useState(false);
  const [referenceQuestion,setReferenceQuestion] = useState<string>();
  const [askPage,setAskPage] = useState<GuideTopic>();
  const [route,setRoute] = useState<GuideRoute|'handbook'>('handbook');
  const [question,setQuestion] = useState('');
  const [include,setInclude] = useState(false);
  const [response,setResponse] = useState<Awaited<ReturnType<typeof api.guideAnswer>>>();
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [copied,setCopied] = useState(false);
  const [topic,setTopic] = useState<GuideTopic>();
  const [pointerTask,setPointerTask] = useState<ReturnType<typeof guideTask>>();
  const [pick,setPick] = useState<GuideTopic>();
  const [target,setTarget] = useState<HTMLElement | null>(null);
  const [launcher,setLauncher] = useState<HTMLButtonElement | null>(null);
  const [card,setCard] = useState<HTMLElement | null>(null);
  const [floating,setFloating] = useState<{x:number;y:number}>();
  const [detached,setDetached] = useState(false);
  const drag = useRef<{x:number;y:number;left:number;top:number;moved:boolean}>();
  const suppressClick = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController>();
  const firstClaim = useRef<ReturnType<typeof api.guide>>();
  const handled = useRef(0);
  const version = useRef(0);
  const titleId = useId();
  const position = usePlacement(mode==='panel' || !!topic,topic && target ? target : launcher,card);

  useEffect(()=>{
    let current=true;
    const rev=version.current;
    const pending = firstClaim.current ??= api.guide('claim');
    pending.then(r=>{
      if (!current || rev!==version.current) return;
      setPrefs(r);
      if (r.welcome) setMode('tour');
    },()=>{ if(current) setError('Guide preferences could not be loaded.'); });
    return ()=>{current=false; active.current?.abort();};
  },[]);
  useEffect(()=>{
    if (!request || handled.current===request.seq) return;
    handled.current=request.seq;
    ++version.current;
    setTopic(undefined); setPick(undefined);
    setPane('menu');
    if (request.kind==='settings-help') {setReturnToPanel(false);setReferenceQuestion(undefined);setArticle('settings');setMode('handbook');return;}
    if (request.kind==='tour') {setMode('tour');return;}
    setMode('panel');
    api.guide('enable').then(state => {setPrefs(state);channel.current?.postMessage(state);},()=>setError('Could not save the guide preference.'));
  },[request]);
  useEffect(()=>{
    const replay=()=>{ setTopic(undefined);setPick(undefined);setMode('tour'); };
    window.addEventListener('nethos-welcome',replay);
    return ()=>window.removeEventListener('nethos-welcome',replay);
  },[]);
  useEffect(()=>{
    active.current?.abort(); active.current=undefined; setBusy(false); setInclude(false); setAskPage(undefined); setResponse(undefined); setError(''); setCopied(false); setQuestion('');
  },[context.screen,context.project,context.thread]);
  useEffect(()=>{
    if (mode==='panel' && !blocked && card) {
      const focus = pick ? card.querySelector('select') : pane==='ask' ? input.current : card.querySelector<HTMLButtonElement>(pane==='agent' ? '.guide-back' : '.guide-choices button');
      focus?.focus({preventScroll:true});
    }
    if (mode!=='panel' || blocked) { active.current?.abort(); active.current=undefined; setBusy(false); }
  },[mode,blocked,pick,pane,card]);
  useEffect(()=>{
    if (mode!=='panel' || blocked) return;
    const closeOutside=(event:PointerEvent)=>{
      const node=event.target as Node;
      if (!card?.contains(node) && !launcher?.contains(node)) {setMode('idle');setPick(undefined);}
    };
    document.addEventListener('pointerdown',closeOutside);
    return ()=>document.removeEventListener('pointerdown',closeOutside);
  },[mode,blocked,card,launcher]);
  useEffect(()=>{
    if (!floating) return;
    const resize=()=>setFloating(p=>p && {x:clamp(p.x,8,innerWidth-54),y:clamp(p.y,8,innerHeight-54)});
    window.addEventListener('resize',resize);
    return ()=>window.removeEventListener('resize',resize);
  },[!!floating]);
  useEffect(()=>{
    if (!topic) {setTarget(null);return;}
    const selector='[data-guide="'+GUIDE_TOPICS[topic].anchor+'"]';
    let pointed: HTMLElement | null=null;
    const locate=()=>{
      const anchor=document.querySelector<HTMLElement>(selector);
      const node=anchor instanceof HTMLOptionElement ? anchor.closest('select') : anchor;
      if (!node) {
        if (pointed) { pointed.classList.remove('guide-target'); pointed=null; setTarget(null); setTopic(undefined); }
        return;
      }
      if (pointed===node) return;
      pointed?.classList.remove('guide-target');
      pointed=node;
      node.classList.add('guide-target');
      node.scrollIntoView({block:'nearest',inline:'nearest'});
      setTarget(node);
    };
    locate();
    const watch=new MutationObserver(locate);
    watch.observe(document.body,{subtree:true,childList:true});
    const timer=window.setTimeout(()=>{if(!pointed?.isConnected){setTopic(undefined);setMode('panel');setError('This control is unavailable on the current screen.');}},4000);
    const dismiss=(e:KeyboardEvent)=>{if(e.key==='Escape') {setTopic(undefined);focusLauncher(launcher);}};
    const click=(e:PointerEvent)=>{
      if (e.target instanceof Element && !e.target.closest('.guide-pointer-card')) setTopic(undefined);
    };
    document.addEventListener('keydown',dismiss);document.addEventListener('pointerdown',click,true);
    return ()=>{ watch.disconnect(); clearTimeout(timer);pointed?.classList.remove('guide-target');document.removeEventListener('keydown',dismiss);document.removeEventListener('pointerdown',click,true); };
  },[topic,launcher]);

  useEffect(() => {
    if (topic && target && card) card.querySelector('button')?.focus({preventScroll:true});
  }, [topic,target,card]);

  const channel = useRef<BroadcastChannel>();
  useEffect(() => {
    const bus = new BroadcastChannel('nethos-guide-preferences');
    channel.current = bus;
    bus.onmessage = ({data}) => {
      if (typeof data?.enabled !== 'boolean') return;
      ++version.current;
      setPrefs({enabled:data.enabled,seen:true});
      if (!data.enabled) { setMode('idle'); setTopic(undefined); setPick(undefined); }
    };
    return () => { bus.close(); channel.current=undefined; };
  }, []);

  useEffect(()=>{
    const open = (event:Event) => {
      const detail = event instanceof CustomEvent ? event.detail : undefined;
      setTopic(undefined); setPick(undefined); setPane('menu');
      setReturnToPanel(false);
      setReferenceQuestion(typeof detail?.question === 'string' ? detail.question : undefined);
      setArticle(isGuideTopic(detail?.topic) ? detail.topic : pageTopic(context.screen)); setMode('handbook');
    };
    window.addEventListener('nethos-handbook',open);
    return ()=>window.removeEventListener('nethos-handbook',open);
  },[context.screen]);

  const close=()=>{setMode('idle');setPick(undefined);setTopic(undefined);focusLauncher(launcher);};
  const show=(id:GuideTopic,pid?:string)=>{

    const choice=pid ?? context.project ?? (id!=='widgets' && projects.length===1 ? projects[0].id : undefined);
    if (projectTopic(id) && !choice && projects.length) {
      setTopic(undefined); setMode('panel'); setPick(id); setError('');
      return;
    }
    if (id==='health' && choice===context.project && context.project && !document.querySelector('[data-guide="health"]')) {
      setMode('panel'); setError('Health is available in a project with a Git repository.'); return;
    }
    const destination=projectTopic(id) && !choice ? 'projects' : id;
    setQuestion(''); setResponse(undefined); setError(''); setCopied(false);
    const targetTask = destination==='plan' && mode==='panel' && pane==='ask' && task?.topic==='plan' ? task : undefined;
    setPointerTask(targetTask?.planMode ? targetTask : undefined);
    setPick(undefined); setMode('idle');setTarget(null);setTopic(destination);
    navigate(destination,choice,targetTask?.planMode);
  };
  const ask=async()=>{
    if (!question.trim() || active.current) return;
    if (route === 'handbook') {
      setError(''); setResponse(handbookAnswer(question,context.screen,askPage)); return;
    }
    const ctl=new AbortController();active.current=ctl;setBusy(true);setResponse(undefined);setError('');setCopied(false);
    try {
      const result=await api.guideAnswer({screen:context.screen, project:context.project, ...(include && context.thread && {thread:context.thread}),question,route,article:askPage},ctl.signal);
      if (!ctl.signal.aborted) setResponse(result);
    } catch(e){if (!ctl.signal.aborted)setError((e as Error).message);}
    finally {if(active.current===ctl){active.current=undefined;setBusy(false);}}
  };
  const hide=async()=>{
    const rev=++version.current;
    try { const state=await api.guide('hide');if(rev===version.current){setPrefs(state);channel.current?.postMessage(state);close();} }
    catch {setError('Could not hide the guide. Try again.');}
  };

  const read = (id: GuideTopic, format: 'handbook' | 'tutorials' = 'handbook') => {

    setReturnToPanel(true);
    setReferenceQuestion(pane === 'ask' && response ? question : undefined);
    setArticle(id);
    setMode(format);
  };
  const startAsk = (id?:GuideTopic) => {
    setRoute('handbook');setPane('ask');setMode('panel');setPick(undefined);setAskPage(id);setQuestion('');
    setResponse(undefined);setError('');setCopied(false);setInclude(false);
  };
  const goBack = () => {
    active.current?.abort();active.current=undefined;setBusy(false);setError('');
    setPane('menu');setPick(undefined);
  };
  const openAgentGuide = () => { setError(''); setPane('agent'); };
  const task = guideTask(question, askPage);
  const localTask = task?.local;
  const planAction = task?.planMode==='merge' ? 'Show merge order' : task?.planMode==='trackers' ? 'Show trackers' : undefined;
  const next = topic && projects.length ? nextStop[topic] : undefined;
  const button=<button ref={setLauncher} className={'guide-launch'+(floating?' floating':'')} style={floating?{left:floating.x,top:floating.y}:undefined}
    type="button" aria-label="Nethos guide" aria-expanded={mode==='panel'} title="Nethos guide · drag to move"
    onClick={e=>{if(suppressClick.current && e.detail!==0){suppressClick.current=false;return;}setTopic(undefined);setPick(undefined);setPane('menu');setMode(mode==='panel'?'idle':'panel');}}
    onPointerDown={e=>{if(e.button!==0)return;const rect=e.currentTarget.getBoundingClientRect();suppressClick.current=false;drag.current={x:e.clientX,y:e.clientY,left:rect.left,top:rect.top,moved:false};e.currentTarget.setPointerCapture(e.pointerId);}}
    onPointerMove={e=>{const d=drag.current;if(!d)return;const dx=e.clientX-d.x,dy=e.clientY-d.y;if(!d.moved && Math.hypot(dx,dy)<6)return;d.moved=true;setMode('idle');setFloating({x:clamp(d.left+dx,8,innerWidth-54),y:clamp(d.top+dy,8,innerHeight-54)});}}
    onPointerUp={()=>{suppressClick.current=!!drag.current?.moved;if(drag.current?.moved)setDetached(true);drag.current=undefined;}} onPointerCancel={()=>{drag.current=undefined;}}>
    Guide
  </button>;
  return <>
    {prefs.enabled && dock && !(blocked && detached) && createPortal(button,detached ? document.body : dock)}
    {mode==='tour' && createPortal(<WelcomeTour close={close}/>,document.body)}
    {(mode==='handbook' || mode==='tutorials') && createPortal(<GuideHandbook key={mode} startTutorial={mode==='tutorials'} section={section} selected={article} select={setArticle} question={referenceQuestion}
      close={()=>setMode(returnToPanel && prefs.enabled ? 'panel' : 'idle')} point={id=>show(id)} ask={startAsk}/>,document.body)}
    {mode==='panel' && !blocked && createPortal(<section ref={setCard} role="dialog" aria-labelledby={titleId} className="guide-panel" style={{top:position.top,left:position.left}}
      onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();close();}}}>
      <header>{(pane!=='menu' || pick) && <button className="guide-back" aria-label="Guide options" onClick={goBack}>‹</button>}
        <strong id={titleId}>{pick?'Choose a project':pane==='ask'?'Ask the guide':pane==='agent'?'Agent guide':'Nethos guide'}</strong><button aria-label="Collapse guide" onClick={close}>−</button></header>
      {pick ? <div className="guide-pick"><label>Choose a project<select className="field" defaultValue="" onChange={e=>{if(e.target.value)show(pick,e.target.value);}}><option disabled value="">Select project…</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><button className="link-quiet" onClick={()=>setPick(undefined)}>Back</button></div> :
      pane==='agent' ? <AgentGuide/> :
      pane==='menu' ? <div className="guide-choices">
        <button onClick={()=>{setMode('tour');}}><Icon name="layers"/><span>Take a walkthrough</span><b aria-hidden="true">→</b></button>
        <button onClick={()=>{close();explore();}}><Icon name="folder"/><span>Try sample workspace</span><b aria-hidden="true">→</b></button>
        <button onClick={()=>read(pageTopic(context.screen),'tutorials')}><Icon name="layers"/><span>Tutorials</span><b aria-hidden="true">→</b></button>
        <button onClick={()=>startAsk()}><Icon name="message"/><span>Ask a question</span><b aria-hidden="true">→</b></button>
        <button onClick={()=>read(pageTopic(context.screen))}><Icon name="folder"/><span>Browse the handbook</span><b aria-hidden="true">→</b></button>
      </div> :
      <><form onSubmit={e=>{e.preventDefault();void ask();}}>
        <label htmlFor={titleId+'-question'}>{askPage?'Question about '+HANDBOOK[askPage].name:'How can I help?'}</label>
        <input ref={input} id={titleId+'-question'} className="field" placeholder="How do I group my chats?" value={question} maxLength={2000} disabled={busy} onChange={e=>{setQuestion(e.target.value);setResponse(undefined);setCopied(false);setError('');}}/>
        <div className="guide-controls"><select className="field" aria-label="Guide answer provider" value={route} disabled={busy} onChange={e=>{setRoute(e.target.value as GuideRoute|'handbook');setInclude(false);setResponse(undefined);setCopied(false);setError('');}}><option value="handbook">Local handbook</option>{Object.entries(providers).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select>
        {busy?<button type="button" className="btn small" onClick={()=>{active.current?.abort();active.current=undefined;setBusy(false);}}>Cancel</button>:<button className="btn small primary" disabled={!question.trim()}>{route==='claude-handoff'?'Prepare brief':'Ask'}</button>}</div>
        {route!=='handbook' && context.project && context.thread && <label className="guide-check"><input type="checkbox" checked={include} disabled={busy} onChange={e=>{setInclude(e.target.checked);setResponse(undefined);setCopied(false);}}/> Include this chat’s title and latest reply excerpt</label>}
        <small>{route==='handbook'?'Searches this device’s handbook. Choose Codex or Claude for a model answer.':route==='claude-handoff'?'Prepares a local brief with your question, guide text, screen and current project name if available. Review before pasting.':'Sends your question, guide text, screenshot captions, screen and current project name if available to this provider.'}</small>
      </form>
      {busy && <p className="guide-message" role="status"><GuideBot working /> {route === 'claude-handoff' ? 'Preparing your Claude brief…' : `Reading the manual with ${route === 'anthropic-api' ? 'Claude' : 'Codex'}…`}</p>}
      {response?.answer && <div className="guide-answer" aria-label="Guide answer"><ReactMarkdown allowedElements={['p','ol','ul','li','strong','em','code','h3','h4','br']} unwrapDisallowed skipHtml>{response.answer}</ReactMarkdown>{localTask === 'agent' ? <button className="btn small" onClick={openAgentGuide}>Open agent guide</button> :
          !localTask && response.destination && <button className="btn small" onClick={()=>show(response.destination!)}>{response.destination==='plan' && planAction ? planAction : GUIDE_TOPICS[response.destination].action} <span aria-hidden="true">→</span></button>}</div>}
      {response?.brief && <div className="guide-brief"><button className="btn small" onClick={async()=>{try{await navigator.clipboard.writeText(response.brief!);setCopied(true);}catch{setError('Open the brief below to copy it manually.');}}}>{copied?'Copied':'Copy brief for Claude Code'}</button><details><summary>Review brief</summary><textarea readOnly aria-label="Claude Code guide brief" value={response.brief}/></details></div>}
      {!!response?.sources?.length && <div className="guide-references"><strong>Handbook references</strong>{response.sources.map(id=><button key={id} onClick={()=>read(id)}><span>{HANDBOOK[id].name} <span aria-hidden="true">↗</span></span><small>{guideTask(question,id)?.path ?? handbookPaths[id]}</small></button>)}</div>}
      {!response && !busy && !question.trim() && <div className="guide-topics">
        {['What can Nethos do?', 'How do I share a decision?', 'Why is my request still queued?'].map(example =>
          <button key={example} onClick={()=>{setAskPage(undefined);setQuestion(example);input.current?.focus();}}>{example}<span aria-hidden="true">↗</span></button>)}
      </div>}
      {!response && !busy && !!question.trim() && !localTask && <div className="guide-topics" aria-label="Show me in Nethos">{handbookSources(question,context.screen,askPage).map(id=><button key={id} title={GUIDE_TOPICS[id].hint} onClick={()=>show(id)}>{GUIDE_TOPICS[id].title}<span aria-hidden="true">→</span></button>)}</div>}</>}
      {error && <p className="guide-message" role="alert">{error}</p>}
      <footer><a href="./Nethos-Field-Guide.pdf" target="_blank" rel="noreferrer">Field guide</a>{pane==='menu' && !pick && <button onClick={openAgentGuide}>Agent guide</button>}{floating && <button onClick={()=>{setFloating(undefined);setDetached(false);}}>Dock</button>}<button onClick={()=>void hide()}>Hide guide</button></footer>
    </section>,document.body)}
    {topic && target?.isConnected && !blocked && createPortal(<aside ref={setCard} className="guide-pointer-card" style={{top:position.top,left:position.left}} aria-label="Guide pointer">
      <i aria-hidden="true" className={'guide-tip tip-'+position.edge} style={position.edge === 'left' || position.edge === 'right' ? {top:position.offset} : {left:position.offset}} />
      <header><strong>{pointerTask?.title ?? GUIDE_TOPICS[topic].title}</strong></header><p>{pointerTask?.path ?? GUIDE_TOPICS[topic].hint}</p>
      <footer><button className="btn small" onClick={close}>Got it</button>
        {next && <button className="link-quiet" onClick={()=>show(next)}>{GUIDE_TOPICS[next].action} <span aria-hidden="true">→</span></button>}</footer>
    </aside>,document.body)}
  </>;
}
