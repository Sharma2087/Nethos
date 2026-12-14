// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { RunResult } from '../util';

export type Reader = (args: string[]) => Promise<RunResult>;
export interface Migration {
  path: string;
  change: string;
  family: string;
  root: string;
  version?: string;
  parents?: string[];
  note?: string;
}
export interface MigrationDiff { files: Migration[]; incomplete?: string }

function classify(file: string): Pick<Migration, 'family' | 'root' | 'version'> | undefined {
  const dir = file.slice(0, file.lastIndexOf('/') + 1);
  const name = file.slice(dir.length);
  if (/\/versions\/$/.test('/'+dir) && name.endsWith('.py') && name !== '__init__.py')
    return {family:'Alembic candidate', root:dir};
  const flyway = /^[VR](.*?)__.+\.sql$/i.exec(name);
  if (flyway) return {family:'Flyway',root:dir,version:flyway[1] && flyway[1].replace(/_/g,'.') || undefined};
  if (!/(^|\/)(?:migrations?|db\/changesets?)(\/|$)/i.test(dir)) return;
  if (name === '__init__.py' || !/\.(py|rb|sql|ts|js|xml|ya?ml|json)$/i.test(name)) return;
  return {family:'Migration',root:dir};
}

function literal(value: string): string | undefined {
  return /^(['"])([\w.-]+)\1$/.exec(value.trim())?.[2];
}

function parents(value: string | undefined): string[] | undefined {
  if (!value) return;
  if (value === 'None') return [];
  const one = literal(value);
  if (one) return [one];
  if (!/^\(.*\)$/.test(value)) return;
  const parts = value.slice(1,-1).replace(/,\s*$/,'').split(',').map(literal);
  if (parts.length && parts.every((p): p is string => !!p)) return parts;
}

function field(text: string, key: string) {
  // Only module-level literal assignments in conventional Alembic files.
  const lines = [...text.matchAll(new RegExp('^'+key+'(?:\\s*:[^=\\n]+)?[ \\t]*=[ \\t]*([^\\n#]+)', 'gm'))];
  return lines.length === 1 ? lines[0][1].trim() : undefined;
}

export async function migrationDiff(read: Reader, base: string, head: string): Promise<MigrationDiff> {
  const diff = await read(['diff','--no-ext-diff','--no-textconv','--no-renames','--name-status','-z',base+'...'+head,'--']);
  if (diff.code !== 0) return {files:[],incomplete:'Git could not compare the committed changes.'};
  const fields = diff.stdout.split('\0');
  const files: Migration[] = [];
  for (let i=0;i+1<fields.length;i+=2) {
    const change = fields[i], file = fields[i+1];
    const item = classify(file);
    if (!item) continue;
    if (files.length === 64) return {files,incomplete:'More than 64 migration files changed. Review the full diff.'};
    const m: Migration = {...item,path:file,change};
    files.push(m);
    if (change !== 'A') { m.note='An existing migration was changed or removed.'; continue; }
    if (item.family !== 'Alembic candidate') { m.note='Review database compatibility and deployment order.'; continue; }
    const object = head+':'+file;
    const size = await read(['cat-file','-s',object]);
    const blob = size.code === 0 && Number(size.stdout) <= 65536 ? await read(['cat-file','blob',object]) : undefined;
    if (blob?.code === 0) {
      m.version = literal(field(blob.stdout,'revision') ?? '');
      m.parents = parents(field(blob.stdout,'down_revision'));
      const depends = field(blob.stdout,'depends_on');
      if (depends && depends !== 'None') m.note='This migration declares extra dependencies. Review them before landing.';
    }
    if (!m.version || !m.parents) m.note='Revision metadata needs manual review.';
    else m.family='Alembic';
  }
  return {files};
}

export function migrationConcerns(branch: string, order: string[], changes: Map<string,MigrationDiff>, production?: MigrationDiff): string[] {
  const reasons = new Set<string>();
  const mine = changes.get(branch);
  if (!mine) return ['Migration comparison unavailable.'];
  if (mine.incomplete) reasons.add(mine.incomplete);
  for (const file of mine.files) {
    if (file.note) reasons.add(file.note);
    const compare = (other: string, peer: Migration, later: boolean) => {
      if (peer.root !== file.root) return;
      // The same committed file can occur in both sides of a stack. Classify its
      // revision once. A content disagreement is checked by Git's rehearsal.
      if (peer.path === file.path) return;
      if (file.version && file.version === peer.version) reasons.add('Duplicate migration version '+file.version+' on '+other+'.');
      if (file.parents && peer.version && file.parents.includes(peer.version) && later)
        reasons.add('Land '+other+' first. It supplies revision '+peer.version+'.');
      if (file.parents?.some(p=>peer.parents?.includes(p)) && file.version !== peer.version)
        reasons.add('Parallel migration heads with '+other+'. Check whether a merge revision is required.');
    };
    if (file.version && file.parents?.includes(file.version)) reasons.add('Migration '+file.version+' lists itself as a parent.');
    for (const peer of mine.files) if (peer!==file) compare('this branch',peer,false);
    for (const [name,diff] of changes) if (name !== branch) for (const peer of diff.files) compare(name,peer,order.indexOf(name)>order.indexOf(branch));
    for (const peer of production?.files ?? []) {
      if (peer.path === file.path) reasons.add('Production also changed '+peer.path+'. Compare its contents.');
      else compare('the production branch',peer,false);
    }
  }
  return [...reasons];
}


interface RevisionIndex {ids:Map<string,string>;children:Map<string,string[]>;complete:boolean}
// A complete index of an immutable tree can serve the next watch cycle.
const revisionIndexes=new Map<string,RevisionIndex>();
export async function baseRevisions(read:Reader, base:string, changes:Map<string,MigrationDiff>, repository:string) {
  const roots=new Set([...changes.values()].flatMap(d=>d.files.filter(m=>m.family==='Alembic').map(m=>m.root)));
  const known=new Map<string,RevisionIndex>();
  let budget=256;
  for (const root of roots) {
    const key=JSON.stringify([repository,base,root]);
    const cached=revisionIndexes.get(key);
    if (cached) {known.set(root,cached);continue;}
    const tree=await read(['ls-tree','-r','-z',base,'--',':(literal)'+root]);
    const index={ids:new Map<string,string>(),children:new Map<string,string[]>(),complete:tree.code===0};
    known.set(root,index);
    if (!index.complete) continue;
    for (const line of tree.stdout.split('\0')) {
      const match=/^100(?:644|755) blob ([a-f0-9]+)\t(.+)$/s.exec(line);
      if (!match || !match[2].endsWith('.py') || match[2].endsWith('/__init__.py')) continue;
      if (budget<=0) {index.complete=false;break;}
      budget--;
      const size=await read(['cat-file','-s',match[1]]);
      if (size.code!==0 || Number(size.stdout)>65536) {index.complete=false;continue;}
      const blob=await read(['cat-file','blob',match[1]]);
      const id=blob.code===0 ? literal(field(blob.stdout,'revision') ?? '') : undefined;
      if (!id) index.complete=false;
      else {
        index.ids.set(id,match[2]);
        for (const parent of parents(field(blob.stdout,'down_revision')) ?? []) {
          const siblings=index.children.get(parent) ?? [];
          siblings.push(id);
          index.children.set(parent,siblings);
        }
      }
    }
    if (index.complete) {
      if (revisionIndexes.size>=64) revisionIndexes.delete(revisionIndexes.keys().next().value!);
      revisionIndexes.set(key,index);
    }
  }
  return known;
}
