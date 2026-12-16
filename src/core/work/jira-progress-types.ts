// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

/** Desktop commands contain only an issue selection or the handle to an exact preview. */
export type JiraProgressRequest =
  | { action:'inspect' | 'disable' }
  | { action:'preview'; key?:string }
  | { action:'post' | 'enable' | 'finish' | 'acknowledge'; preview:string };

export interface JiraProgressView {
  enabled:boolean;
  auto:boolean;
  key?:string;
  branch?:string;
  site?:string;
  url?:string;
  title?:string;
  status?:string;
  preview?:string;
  comment?:string;
  done?:boolean;
  transition?:string;
  outstanding?:string;
  paused?:boolean;
  keyFixed?:boolean;
  canAcknowledge?:boolean;
  canEnable?:boolean;
  note?:string;
  receipt?:string;
  /** Only a transition verified by a fresh Jira read can set this. */
  finished?:boolean;
}
