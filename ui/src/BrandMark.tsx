// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { FollowSource } from './api';
import { Icon, type IconName } from './icons';

// The keys are the complete set of bundled images. Never use a user-supplied URL.
const marks = {
  slack: 'color', gmail: 'color', outlook: 'color', jira: 'color', atlassian: 'color',
  google: 'color', drive: 'color', notion: 'color', gitlab: 'color', claude: 'color',
  linear: 'mono', github: 'mono', codex: 'mono', cursor: 'mono', mcp: 'mono',
} as const;
type Brand = keyof typeof marks;

export function BrandMark({ name, size = 16, fallback = 'plug' }: {
  name?: string; size?: number; fallback?: IconName;
}) {
  if (!name || !Object.hasOwn(marks, name)) return <Icon name={fallback} size={size} />;
  return <img className={'brand-mark brand-' + marks[name as Brand]} src={'./marks/' + name + '.svg'}
    width={size} height={size} alt="" aria-hidden="true" draggable={false} />;
}

// Display hints only. Never select a connection or grant access by its display name.
const services: [Brand, RegExp][] = [
  ['slack', /\bslack\b/], ['gmail', /\bgmail\b/],
  ['outlook', /\b(outlook|m365|microsoft ?365|office ?365|work ?iq)\b/],
  ['jira', /\bjira\b/], ['atlassian', /\batlassian\b/], ['linear', /\blinear\b/],
  ['notion', /\bnotion\b/], ['drive', /\b(google ?drive|gdrive|drive)\b/],
  ['github', /\bgithub\b/], ['gitlab', /\bgitlab\b/],
];

export function serviceMark(name: string): Brand | undefined {
  const text = name.toLowerCase().replaceAll('_', ' ');
  return services.find(([, pattern]) => pattern.test(text))?.[0];
}

export function sourceMark(source?: FollowSource) {
  if (source?.kind === 'slack') return 'slack';
  if (source?.binding) return source.binding.scope.service;
  const names = new Set(source?.tools?.map(serviceMark).filter(Boolean));
  if (names.size) return names.size === 1 ? [...names][0] : undefined;
  // Older sources may only have a preset name. Avoid branding arbitrary user labels.
  const preset = source?.label.split(' · ')[0].trim() ?? '';
  if (/^(slack|gmail|outlook|jira|linear|google drive|notion|github|gitlab)$/i.test(preset)) return serviceMark(preset);
}
