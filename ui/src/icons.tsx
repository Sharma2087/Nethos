// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

/** Line icons on a 24-unit grid, drawn in the current text color. */
const PATHS: Record<string, string[]> = {
  play: ['M7 4.5 19 12 7 19.5z'],
  pause: ['M8 5v14','M16 5v14'],
  phone: ['M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2','M11 18h2'],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 11v5', 'M12 7.6h.01'],
  compare: ['M4 6h3c4 0 6 12 10 12h3', 'M4 18h3c1.6 0 2.8-1.8 4-4', 'M13 10c1.3-2.5 2.5-4 4-4h3'],
  hash: ['m10 4-3 16', 'm17 4-3 16', 'M4.5 9h15.8', 'M3.5 15h15.8'],
  close: ['m6 6 12 12', 'M18 6 6 18'],
  image: ['M4 4.5h16v15H4z', 'm4.5 17 4.7-5.2 3.5 3.4 2.8-3.2 4.5 4.8', 'M15.5 9h.01'],
  terminal: ['M3.5 5h17v14h-17z', 'm7 9 3 3-3 3', 'M12 15h4'],
  activity: ['M2 12h4l3-7 4 14 3-7h6'],
  mail: ['M3 5.5h18v13H3z', 'm3.5 6 8.5 6.5L20.5 6'],
  home: ['M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5H15v-6h-6v6H5.5A1.5 1.5 0 0 1 4 19z'],
  plug: ['M9 3v5', 'M15 3v5', 'M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0z', 'M12 17v4'],
  search: ['M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z', 'm20 20-4.8-4.8'],
  sidebar: ['M5 4.5h14A1.5 1.5 0 0 1 20.5 6v12a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18V6A1.5 1.5 0 0 1 5 4.5z', 'M9.5 4.5v15'],
  chevronLeft: ['m14.5 6-6 6 6 6'],
  chevronRight: ['m9.5 6 6 6-6 6'],
  chevronDown: ['m6 9.5 6 6 6-6'],
  plus: ['M12 5v14', 'M5 12h14'],
  refresh: ['M19.5 12a7.5 7.5 0 1 1-2.2-5.3', 'M19.5 4.5v4h-4'],
  sliders: ['M4 7h9', 'M17 7h3', 'M4 17h3', 'M11 17h9', 'M15 4.5v5', 'M9 14.5v5'],
  sun: ['M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M12 2.5v2', 'M12 19.5v2', 'm5.3 5.3 1.4 1.4', 'm17.3 17.3 1.4 1.4', 'M2.5 12h2', 'M19.5 12h2', 'm5.3 18.7 1.4-1.4', 'm17.3 6.7 1.4-1.4'],
  moon: ['M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z'],
  monitor: ['M3.5 5.5h17v11h-17z', 'M9 20.5h6', 'M12 16.5v4'],
  // Two panes, one seen through the other.
  glass: ['M9.5 8.5h9A1.5 1.5 0 0 1 20 10v8.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 8 18.5V10a1.5 1.5 0 0 1 1.5-1.5z', 'M16 5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16', 'm11.5 15.5 4-4'],
  gear: ['M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z', 'M19.2 13.6a7.4 7.4 0 0 0 0-3.2l1.7-1.3-1.7-3-2 .8a7.4 7.4 0 0 0-2.8-1.6L14 3.2h-4l-.4 2.1a7.4 7.4 0 0 0-2.8 1.6l-2-.8-1.7 3 1.7 1.3a7.4 7.4 0 0 0 0 3.2l-1.7 1.3 1.7 3 2-.8a7.4 7.4 0 0 0 2.8 1.6l.4 2.1h4l.4-2.1a7.4 7.4 0 0 0 2.8-1.6l2 .8 1.7-3z'],
  expand: ['M9 4H4v5','M15 4h5v5','M20 15v5h-5','M4 15v5h5'],
  arrowUpRight: ['M7.5 16.5 16.5 7.5', 'M9 7.5h7.5V15'],
  bell: ['M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5z', 'M10 20.5a2.2 2.2 0 0 0 4 0'],
  message: ['M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 19 17h-8l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5V7A1.5 1.5 0 0 1 5 5.5z'],
  bolt: ['M13 2.5 5 13.5h6l-1 8 8-11h-6z'],
  merge: ['M7 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', 'M7 21.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', 'M17 17.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', 'M7 7.5v9', 'M7 9.5c0 3.5 3 5.5 7.5 5.5'],
  check: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'm8 12.5 2.8 2.7L16.5 9.5'],
  document: ['M6 3h8l4 4v14H6z', 'M14 3v5h4', 'M9 12h6', 'M9 16h6'],
  folder: ['M3.5 7A1.5 1.5 0 0 1 5 5.5h4l2 2h8A1.5 1.5 0 0 1 20.5 9v9a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18z'],
  branch: ['M6.5 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', 'M6.5 21.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', 'M17.5 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', 'M6.5 7.5v9', 'M17.5 9.5c0 4-4.5 4.5-11 7'],
  layers: ['m12 3.5 9 4.5-9 4.5-9-4.5z', 'm3 12.5 9 4.5 9-4.5', 'm3 16.5 9 4.5 9-4.5'],
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg className={`icon${className ? ` ${className}` : ''}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
