// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { Icon } from '../icons';
import type { ViewSection } from './ViewHelp';
import { preferredLesson, tutorialPath, tutorialsFor, type TutorialId, type Tutorial } from './tutorials';
import { TutorialScene } from './TutorialScene';
import './tutorial.css';

export function HelpMode({ tutorial, change }: { tutorial: boolean; change: (value: boolean) => void }) {
  return <div className="seg help-mode" role="group" aria-label="Help format">
    <button type="button" aria-pressed={tutorial} className={tutorial ? 'sel' : ''} onClick={event => { event.currentTarget.focus(); change(true); }}>
      Tutorial
    </button>
    <button type="button" aria-pressed={!tutorial} className={!tutorial ? 'sel' : ''} onClick={event => { event.currentTarget.focus(); change(false); }}>Reference</button>
  </div>;
}

type OnExample = (lesson?: Tutorial) => void;

export function TutorialSteps({ id, preferred, active, onExample }: {
  id: TutorialId; preferred?: ViewSection; active: boolean; onExample?: OnExample;
}) {
  const lessons = tutorialsFor(id);
  return <LessonPicker key={id} lessons={lessons} active={active} initial={preferredLesson(lessons, preferred)} onExample={onExample}/>;
}

export function ExampleReference({ lesson }: { lesson: Tutorial }) {
  return <section className="tutorial-reference">
    <strong>{lesson.title}</strong>
    <p className="tutorial-path">{tutorialPath(lesson)}</p>
    <ol>{lesson.steps.map(([,label,,instruction]) => <li key={label}>{instruction}</li>)}</ol>
  </section>;
}

function LessonPicker({ lessons, initial, active, onExample }: {
  lessons: Tutorial[]; initial: number; active: boolean; onExample?: OnExample;
}) {
  const [index, setIndex] = useState(initial);
  const item = lessons[index];
  // The first lesson uses the view’s reference. Keep a specific example selected
  // when switching formats, including when opening from a project subview.
  useEffect(() => {
    if (active) onExample?.(index === 0 ? undefined : item);
  }, [active, index, item, onExample]);
  return <section hidden={!active} className="tutorial" aria-label="Guided sample">
    {lessons.length > 1
      ? <select className="field" aria-label="Choose tutorial" value={index} onChange={event => setIndex(Number(event.target.value))}>
          {lessons.map((lesson, i) => <option key={lesson.title} value={i}>{lesson.title}</option>)}
        </select>
      : <strong className="tutorial-title">{item.title}</strong>}
    <div className="tutorial-path">{tutorialPath(item)}</div>
    <Sample key={index} lesson={item}/>
  </section>;
}

function Sample({ lesson }: { lesson: Tutorial }) {
  const [step, go] = useState(0);
  const last = lesson.steps.length - 1;
  const [icon, label, , instruction] = lesson.steps[step];
  return <>
    <div className="tutorial-scene" aria-label="Fictional Harbor project" role="group">
      <div className="tutorial-caption"><Icon name={icon} size={15}/>{label}<span>Harbor · Sample</span></div>
      <div className="lesson-frame" key={step}><TutorialScene lesson={lesson} step={step}/></div>
    </div>
    <div className="tutorial-rows" role="group" aria-label="Sample steps" onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      event.stopPropagation();
      const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
      const focused = buttons.indexOf(event.target as HTMLButtonElement);
      const next = Math.max(0, Math.min(last, focused + (event.key === 'ArrowLeft' ? -1 : 1)));
      go(next);
      buttons[next].focus();
    }}>
      {lesson.steps.map(([, name], i) =>
        <button type="button" key={name} aria-label={'Step ' + (i + 1) + ', ' + name} title={name}
          aria-current={step === i ? 'step' : undefined} data-complete={i < step} onClick={() => go(i)}/>)}
    </div>
    <div className="tutorial-instruction" role="status" aria-atomic="true">
      <strong>Step {step + 1} of {lesson.steps.length}</strong>
      <div>{instruction}</div>
    </div>
    <div className="tutorial-controls">
      <button type="button" className="btn ghost" disabled={step === 0} onClick={() => go(step - 1)}>Back</button>
      <button type="button" className="btn primary" onClick={() => go(step === last ? 0 : step + 1)}>
        {step === last ? 'Start over' : 'Next'} <Icon name={step === last ? 'refresh' : 'chevronRight'} size={14}/>
      </button>
    </div>
  </>;
}
