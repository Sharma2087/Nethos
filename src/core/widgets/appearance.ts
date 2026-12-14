// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { WidgetSpec, WidgetData } from './types';

export const statusKeys = ['waiting','running','unknown','other'] as const;
export interface Appearance {
  start:string;
  end:string;
  opacity:number;
  glass:boolean;
  checklist?:boolean;
  layout?:'bars'|'cards';
  initial?:string;
  colors?:Partial<Record<typeof statusKeys[number],string>>;
}
// Assign by semantic key, never by a row's position or current count.
// Reserve separate muted colors for uncertain and inactive observations.
export function activityColors(a?:Appearance) {
  return {
    waiting:a?.colors?.waiting??a?.start??'#e39335',
    running:a?.colors?.running??a?.end??'#18ae89',
    unknown:a?.colors?.unknown??'#9b86b9',
    other:a?.colors?.other??'#7389a3',
  };
}
const hex=(value:unknown)=>typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value);
export function readAppearance(raw:unknown):Appearance {
  const a=raw as Appearance;
  if (!a || typeof a!=='object' || Array.isArray(a) ||
      Object.keys(a).some(k=>!['start','end','opacity','glass','layout','initial','colors','checklist'].includes(k)) ||
      !hex(a.start) || !hex(a.end) || typeof a.glass!=='boolean' ||
      !Number.isInteger(a.opacity) || a.opacity<20 || a.opacity>100 ||
      (a.checklist!==undefined && typeof a.checklist!=='boolean') ||
      (a.layout!==undefined && a.layout!=='bars' && a.layout!=='cards') ||
      (a.initial!==undefined && (typeof a.initial!=='string' || !/^(latest|\d{4}-(0[1-9]|1[0-2]))$/.test(a.initial))) ||
      (a.colors!==undefined && (!a.colors || Array.isArray(a.colors) || typeof a.colors!=='object' ||
        Object.entries(a.colors).some(([k,v])=>!statusKeys.some(s=>k===s) || !hex(v)))))
    throw Error('Check the widget colors, opacity, layout and opening month.');
  return {...a};
}
export function monthly(s:WidgetSpec) {
  return s.query?.source==='commits' && s.query.groupBy==='month' && s.query.measure==='count';
}
export function canExplore(s:WidgetSpec) {
  return s.kind==='query' && !!s.query?.groupBy && s.view==='table' && !s.chart;
}
export function latestComplete(now:number) {
  const date=new Date(now);
  date.setDate(1);
  date.setMonth(date.getMonth()-1);
  return date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0');
}

/** The editor and saved renderer must agree on whether the data fits. */
export function validGroups(data:WidgetData) {
  return data.kind==='table' && data.columns[0]?.key==='x' && data.columns[1]?.key==='value'
    && data.rows.every(r=>typeof r.x==='string' && r.x.trim() && typeof r.value==='number' && Number.isFinite(r.value) && r.value>=0)
    && new Set(data.rows.map(r=>r.x)).size===data.rows.length;
}
