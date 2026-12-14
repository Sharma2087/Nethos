// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { GuideBot } from '../GuideBot';

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Animate in screen coordinates, then leave final placement to layout. */
function flyToPerch(node: HTMLElement, fromX: number, fromY: number, ceiling: number) {
  const distance = Math.hypot(fromX, fromY);
  const lift = clamp(distance * .22, 13, 84);
  const lean = Math.sign(-fromX) * 7;
  function travel(t: number, tilt: number, shape: string) {
    const y = Math.max(ceiling, fromY * (1-t) - 4 * lift * t * (1-t));
    return {transform: `translate(${fromX*(1-t)}px,${y}px) rotate(${tilt}deg) scale(${shape})`};
  }
  return node.animate([
    {...travel(0,0,'1,.97'), offset:0},
    {...travel(.42,lean,'.98,1.03'), offset:.4},
    {...travel(.84,-lean*.35,'1,1'), offset:.71},
    {transform:'scale(1.065,.93)',offset:.84},
    {transform:'scale(.988,1.012)',offset:.94},
    {transform:'none'},
  ], {duration:clamp(340+distance*.42,380,740), easing:'cubic-bezier(.32,0,.24,1)'});
}

/** The tour keeps one actor mounted so each chapter takes off from the previous perch. */
export function TourCoach({ step }: { step: number }) {
  const actor = useRef<HTMLDivElement>(null);
  const previous = useRef<DOMRect>();
  useLayoutEffect(() => {
    const node = actor.current;
    const scene = node?.parentElement;
    const anchor = scene?.querySelector<HTMLElement>('.tour-project, .tour-mock-window');
    if (!node || !scene || !anchor) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let flight: Animation | undefined;
    let lastX: number | undefined, lastY: number | undefined;
    function place() {
      if (!node || !scene || !anchor) return;
      const box = scene.getBoundingClientRect(), target = anchor.getBoundingClientRect();
      const w = node.offsetWidth;
      if (!w || !target.width) return;
      const arrive = lastX === undefined;
      const perches = [.7,.23,.33,.83,.55];
      const x = clamp(target.left-box.left+target.width*perches[step % perches.length]-w/2, 4, scene.clientWidth-w-4);
      const y = clamp(target.top-box.top-w+4, 3, scene.clientHeight-w-3);
      if (x === lastX && y === lastY) return;
      lastX=x; lastY=y;
      flight?.cancel();
      Object.assign(node.style,{left:x+'px',top:y+'px'});
      if (arrive && !motion.matches) {
        const dest = node.getBoundingClientRect(), start = previous.current;
        flight = flyToPerch(node,start ? start.x-dest.x : -60,start ? start.y-dest.y : 16,3-y);
      }
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(scene); observer.observe(anchor);
    const reduced = () => { if (motion.matches) flight?.cancel(); };
    motion.addEventListener('change',reduced);
    return () => { previous.current=node.getBoundingClientRect(); flight?.cancel(); observer.disconnect(); motion.removeEventListener('change',reduced); };
  },[step]);
  return <div className="tour-coach" ref={actor}><GuideBot/></div>;
}

export function GuideLanding({ origin, target, cardAbove }: { origin?: DOMRect; target: HTMLElement; cardAbove: boolean }) {
  const figure = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = figure.current;
    if (!node) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let flight: Animation | undefined;
    let previousX: number | undefined;
    let previousY: number | undefined;
    const place = (arrive: boolean) => {
      const a = target.getBoundingClientRect();
      const w = node.offsetWidth, h = node.offsetHeight;
      const x = clamp(a.right - w, 6, innerWidth - w - 6);
      const y = !cardAbove && a.top >= h + 5 ? a.top - h + 1 : clamp(a.bottom + 2, 5, innerHeight - h - 5);
      if (x === previousX && y === previousY) return;
      previousX = x; previousY = y;
      node.style.left = x + 'px';
      node.style.top = y + 'px';
      flight?.cancel();
      if (!arrive || !origin || motion.matches) return;
      const dx = clamp(origin.left + (origin.width-w)/2, 6, innerWidth-w-6)-x;
      const dy = clamp(origin.top + (origin.height-h)/2, 6, innerHeight-h-6)-y;
      flight = flyToPerch(node,dx,dy,4-y);
    };
    place(true);
    const reposition = () => place(false);
    const cancelMotion = () => { if (motion.matches) flight?.cancel(); };
    const watcher = new ResizeObserver(reposition);
    watcher.observe(target); watcher.observe(document.documentElement);
    window.addEventListener('resize',reposition);
    window.addEventListener('scroll',reposition,true);
    motion.addEventListener('change',cancelMotion);
    return () => {
      watcher.disconnect(); flight?.cancel();
      window.removeEventListener('resize',reposition); window.removeEventListener('scroll',reposition,true);
      motion.removeEventListener('change',cancelMotion);
    };
  },[target,origin,cardAbove]);
  return createPortal(<div className="guide-landing" ref={figure} aria-hidden="true"><GuideBot /></div>,document.body);
}

/** Leave the text launcher and settle into the menu header. */
export function GuideGreeting({ launcher, enter }: { launcher: HTMLElement | null; enter: boolean }) {
  const perch = useRef<HTMLSpanElement>(null);
  const actor = useRef<HTMLDivElement>(null);
  const [arrived,setArrived] = useState(!enter);
  useLayoutEffect(() => {
    if (!enter || !launcher || !perch.current || !actor.current) { setArrived(true); return; }
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    if (motion.matches) { setArrived(true); return; }
    let flight: Animation | undefined;
    let current = true;
    const settle = () => { if (current) setArrived(true); };
    // The panel measures itself on mount. Read its settled position on the next frame.
    const frame = requestAnimationFrame(() => {
      if (!perch.current || !actor.current) return;
      const start = launcher.getBoundingClientRect(), end = perch.current.getBoundingClientRect();
      const dx = start.x + (start.width - end.width) / 2 - end.x;
      const dy = start.y - end.y - end.height * .28;
      Object.assign(actor.current.style,{ left:end.x+'px', top:end.y+'px', visibility:'visible' });
      flight = flyToPerch(actor.current,dx,dy,4-end.top);
      void flight.finished.then(settle,()=>{});
    });
    window.addEventListener('resize',settle);
    window.addEventListener('scroll',settle,true);
    motion.addEventListener('change',settle);
    return () => {
      current=false; cancelAnimationFrame(frame); flight?.cancel();
      window.removeEventListener('resize',settle); window.removeEventListener('scroll',settle,true);
      motion.removeEventListener('change',settle);
    };
  },[launcher,enter]);
  return <span className="guide-greeting" ref={perch} aria-hidden="true">
    {arrived ? <GuideBot/> : createPortal(<div className="guide-emerging" ref={actor} aria-hidden="true"><GuideBot/></div>,document.body)}
  </span>;
}
