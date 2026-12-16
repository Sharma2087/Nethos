// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { Icon } from '../icons';
import type { ViewSection } from './ViewHelp';
import { preferredLesson, tutorialPath, tutorialsFor, type TutorialId, type Tutorial } from './tutorials';
import './tutorial.css';

export function HelpMode({ tutorial, change }: { tutorial: boolean; change: (value: boolean) => void }) {
  return <div className="seg help-mode" role="group" aria-label="Help format">
    <button type="button" aria-pressed={!tutorial} className={!tutorial ? 'sel' : ''} onClick={event => { event.currentTarget.focus(); change(false); }}>Reference</button>
    <button type="button" aria-pressed={tutorial} className={tutorial ? 'sel' : ''} onClick={event => { event.currentTarget.focus(); change(true); }}>
      <Icon name="play" size={13}/> Tutorial
    </button>
  </div>;
}

type OnExample = (lesson?: Tutorial) => void;

export function TutorialPlayer({ id, preferred, active, onExample }: {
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
    <Sample key={index} lesson={item} active={active}/>
  </section>;
}

function Sample({ lesson, active }: { lesson: Tutorial; active: boolean }) {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const last = lesson.steps.length - 1;
  const instruction = lesson.steps[step][3];

  function go(next: number) {
    setPlaying(false);
    setStep(next);
  }

  useEffect(() => {
    if (!playing) return;
    if (!active || document.hidden) {
      setPlaying(false);
      return;
    }
    const pause = () => { if (document.hidden) setPlaying(false); };
    document.addEventListener('visibilitychange', pause);
    // Leave time to read a longer instruction. The last step stays visible.
    const timer = window.setTimeout(() => {
      if (step + 1 === last) setPlaying(false);
      setStep(step + 1);
    }, Math.max(5000, instruction.split(/\s+/).length * 350));
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', pause);
    };
  }, [active, playing, step, last, instruction]);

  return <>
    <div className="tutorial-path">{tutorialPath(lesson)}</div>
    <div className="tutorial-scene" role="group" aria-label="Harbor sample steps" onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      event.stopPropagation();
      const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
      const focused = buttons.indexOf(event.target as HTMLButtonElement);
      const next = Math.max(0, Math.min(last, focused + (event.key === 'ArrowLeft' ? -1 : 1)));
      go(next);
      buttons[next].focus();
    }}>
      <div className="tutorial-caption"><Icon name="folder" size={14}/> Harbor <span>Fictional project</span></div>
      <div className="tutorial-rows">
        <div className="tutorial-highlight" style={{ transform: 'translateY(' + step * 100 + '%)' }}/>
        {lesson.steps.map(([icon, label, example], i) =>
          <button type="button" key={label} aria-current={step === i ? 'step' : undefined} onClick={() => go(i)}>
            <Icon name={icon} size={18}/>
            <span><strong>{label}</strong><span>{example}</span></span>
            {i === step && <Icon name="chevronRight" size={16}/>}
          </button>)}
      </div>
    </div>
    <div className="tutorial-instruction" role="status" aria-atomic="true">
      <strong>Step {step + 1} of {lesson.steps.length}</strong>
      <div key={step}>{instruction}</div>
    </div>
    <div className="tutorial-controls">
      <button type="button" className="btn ghost" onClick={() => {
        if (step === last) setStep(0);
        setPlaying(!playing);
      }}>
        <Icon name={playing ? 'pause' : step === last ? 'refresh' : 'play'} size={15}/>
        {playing ? 'Pause' : step === last ? 'Replay' : 'Play'}
      </button>
      <button type="button" className="btn" disabled={step === 0} onClick={() => go(step - 1)}>Back</button>
      <button type="button" className="btn primary" disabled={step === last} onClick={() => go(step + 1)}>
        Next <Icon name="chevronRight" size={14}/>
      </button>
    </div>
  </>;
}
