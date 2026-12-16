// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { HANDBOOK, handbookOrder, screenshotPath, handbookPaths, guideTasks, guideTask, askGuideReference } from '../../../src/core/guide-handbook';
import type { ViewSection } from './ViewHelp';
import { ExampleReference, HelpMode, TutorialPlayer } from './Tutorial';
import type { Tutorial } from './tutorials';
import { type GuideTopic, GUIDE_TOPICS } from '../../../src/core/guide-topics';

interface Props {
  selected: GuideTopic;
  question?: string;
  startTutorial?: boolean;
  section?: ViewSection;
  select: (page: GuideTopic) => void;
  close: () => void;
  point: (page: GuideTopic) => void;
  ask: (page: GuideTopic) => void;
}

export function GuideHandbook({ selected, select, close, point, ask, question, section, startTutorial = false }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const reader = useRef<HTMLElement>(null);
  const [tutorial, setTutorial] = useState(startTutorial);
  const [example, setExample] = useState<Tutorial>();
  const [expanded,setExpanded] = useState(false);
  const [figure,setFigure]=useState<{file:string;caption:string}>();
  const previousFigure=useRef<HTMLButtonElement|null>(null);
  const zoomButton = useRef<HTMLButtonElement>(null);
  const article = HANDBOOK[selected];
  const selectedTask = question ? guideTask(question,selected) : undefined;
  useEffect(() => {
    const node = dialog.current;
    const opener = document.activeElement;
    node?.showModal();
    return () => {
      node?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({preventScroll:true});
    };
  }, []);
  useEffect(() => {
    const task = !example && reader.current?.querySelector('details[open]');
    if (!expanded && task) task.scrollIntoView({block:'nearest'});
    else reader.current?.scrollTo(0,0);
  }, [selected,expanded,question,tutorial,example]);
  const toggleImage = () => {
    if (expanded && figure) {
      setFigure(undefined);
      setExpanded(false);
      requestAnimationFrame(()=>previousFigure.current?.focus());
      return;
    }
    setExpanded(!expanded);
    requestAnimationFrame(() => zoomButton.current?.focus({preventScroll:true}));
  };

  return <dialog className={'guide-handbook'+(expanded?' image-open':'')} ref={dialog} aria-labelledby="handbook-title"
    onCancel={event=>{event.preventDefault();if(expanded)toggleImage();else close();}}>
    <header><h2 id="handbook-title">{tutorial ? 'Tutorials' : 'Nethos handbook'}</h2>
      <button className="btn icon-btn" aria-label={tutorial ? 'Close tutorials' : 'Close handbook'} onClick={close}>×</button></header>
    <div className="handbook-content">
      {!expanded && <nav aria-label="Handbook pages">{handbookOrder.map(id =>
        <button key={id} aria-current={id===selected?'page':undefined} onClick={()=>{
          if (id!==selected) setExample(undefined);
          select(id);
        }}>{HANDBOOK[id].name}</button>)}</nav>}
      <article ref={reader}>
        <h3>{article.name}</h3>
        {!expanded && <HelpMode tutorial={tutorial} change={setTutorial}/>}
        <TutorialPlayer id={selected} preferred={section} active={tutorial} onExample={setExample}/>
        {!tutorial && <>
          <div hidden={expanded}>
            {example ? <ExampleReference lesson={example}/> :
              <><p className="handbook-path">{handbookPaths[selected]}</p><p>{article.summary}</p><ol>{article.steps.map(step=><li key={step}>{step}</li>)}</ol></>}
            {guideTasks.filter(task=>task.topic === selected).map(task=><details className="handbook-task" key={task.title} open={task === selectedTask}>
              <summary>{task.title}</summary>{task.why && <p>{task.why}</p>}<p className="handbook-path">{task.path}</p>
              <ol>{task.steps.map(step=><li key={step}>{step}</li>)}</ol>
              {task.figure && <figure className="handbook-example">
                <button className="handbook-shot" aria-label={'Enlarge screenshot · '+task.title} onClick={event=>{
                  previousFigure.current=event.currentTarget;
                  setFigure(task.figure);toggleImage();
                }}><img loading="lazy" src={'./handbook/'+task.figure.file} alt={task.figure.caption}/></button>
                <figcaption>{task.figure.caption} <span>Sample workspace</span></figcaption>
              </figure>}
            </details>)}</div>
          <figure><button ref={zoomButton} className="handbook-shot" aria-label={expanded?'Reduce screenshot':'Enlarge screenshot'} aria-expanded={expanded} onClick={toggleImage}>
            <img src={figure?'./handbook/'+figure.file:screenshotPath(selected)} alt={figure?.caption??article.caption} /></button>
            <figcaption>{figure?.caption??article.caption} <span>Sample workspace</span></figcaption>
          </figure>
        </>}
      </article>
    </div>
    <footer><button className="btn small" onClick={()=>ask(selected)}>Ask about this page</button>
      <button className="btn small primary" onClick={()=>point(selected)}>{GUIDE_TOPICS[selected].action} <span aria-hidden="true">→</span></button></footer>
  </dialog>;
}

export function AskHandbookLink({question,screen}:{question:string;screen:string}) {
  const topic = askGuideReference(question,screen);
  if (!topic) return null;
  return <button type="button" className="btn small" onClick={()=>{
    window.dispatchEvent(new CustomEvent('nethos-handbook',{detail:{topic,question}}));
  }}>Read the guide · {HANDBOOK[topic].name} <span aria-hidden="true">↗</span></button>;
}
