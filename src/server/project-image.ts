// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { constants } from 'node:fs';
import { open, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Project, Session } from '../core/types';

const maxBytes = 6 * 1024 * 1024;
const within = (root: string, file: string) => file === root || file.startsWith(root + path.sep);
const visibleFile = (root: string, file: string) => within(root, file) &&
  !path.relative(root, file).split(path.sep).some(part => part.startsWith('.'));

function imageType(data: Buffer) {
  if (data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (data[0] === 255 && data[1] === 216 && data[2] === 255) return 'image/jpeg';
  if (['GIF87a','GIF89a'].includes(data.toString('ascii',0,6))) return 'image/gif';
  if (data.toString('ascii',0,4) === 'RIFF' && data.toString('ascii',8,12) === 'WEBP') return 'image/webp';
}

/** Resolve relative links against the recorded checkout, then restrict the read to this project's mapped folders. */
export async function readProjectImage(project: Project, thread: Session | undefined, reference: unknown) {
  if (typeof reference !== 'string' || reference.length > 4096 || !/\.(?:png|jpe?g|gif|webp)$/i.test(reference)) return;
  if (thread && (thread.projectId !== project.id || !project.sessionIds.includes(thread.id))) return;
  const roots = [project.root, ...(project.folders ?? []), ...project.worktrees.filter(w => w.exists).map(w => w.path)]
    .filter(root => path.isAbsolute(root) && path.dirname(root) !== root);
  const candidate = path.resolve(thread?.cwd || project.root, reference);
  if (!roots.some(root => visibleFile(root, candidate))) return;
  try {
    const real = await realpath(candidate);
    const canonical = await Promise.all([...new Set(roots)].map(root => realpath(root).catch(() => '')));
    if (!canonical.some(root => root && root !== '/' && visibleFile(root, real))) return;
    const file = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size > maxBytes || info.size < 12 || await realpath(candidate) !== real) return;
      const current = await stat(real);
      if (current.ino !== info.ino || current.dev !== info.dev) return;
      const data = Buffer.alloc(info.size);
      let offset = 0;
      while (offset < data.length) {
        const { bytesRead } = await file.read(data, offset, data.length - offset, offset);
        if (!bytesRead) return;
        offset += bytesRead;
      }
      const type = imageType(data);
      if (type) return { type, data };
    } finally { await file.close(); }
  } catch { return; }
}
