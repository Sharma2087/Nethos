// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

export const SKY_SCENES = [
  { id: 'sunrise', label: 'Sunrise' },
  { id: 'daylight', label: 'Daylight' },
  { id: 'evening', label: 'Blue hour' },
  { id: 'aurora', label: 'Aurora' },
] as const;

export type SkyScene = (typeof SKY_SCENES)[number]['id'];
export interface Appearance {
  theme: 'system' | 'light' | 'dark';
  glass: boolean;
  /** Omitted for the original, plain workspace and for preferences from earlier versions. */
  sky?: 'auto' | SkyScene;
}

export const DEFAULT_APPEARANCE: Appearance = { theme: 'light', glass: false };

export function cleanAppearance(raw: unknown): Appearance {
  const r = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const sky = r.sky === 'auto' ? 'auto' : SKY_SCENES.find(scene => scene.id === r.sky)?.id;
  return {
    theme: r.theme === 'light' || r.theme === 'dark' || r.theme === 'system' ? r.theme : DEFAULT_APPEARANCE.theme,
    glass: r.glass === true,
    ...(sky && { sky }),
  };
}

export function skyAt(sky: Appearance['sky'], hour: number): SkyScene | undefined {
  if (sky !== 'auto') return sky;
  if (hour < 5 || hour >= 21) return 'aurora';
  if (hour < 9) return 'sunrise';
  return hour < 17 ? 'daylight' : 'evening';
}
