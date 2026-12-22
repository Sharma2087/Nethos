// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

export const projectWidgetPages = {overview:'Overview', plan:'Plan', work:'Branches', health:'Health'} as const;
export type ProjectWidgetPage = keyof typeof projectWidgetPages;
export interface WidgetPosition {id:string; page:ProjectWidgetPage}

export function projectWidgetPage(page:unknown, repo:boolean):ProjectWidgetPage {
  if (typeof page !== 'string' || !Object.hasOwn(projectWidgetPages,page) ||
      (!repo && (page === 'work' || page === 'health'))) throw Error('Choose an available page in this project.');
  return page as ProjectWidgetPage;
}
