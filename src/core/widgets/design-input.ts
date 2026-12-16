// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { PromptImage } from '../agent/types';

/** Request-only input. Never attach this object to a job, spec or notification. */
export interface DesignInput { images?: PromptImage[]; notes?: string }
const imageLimit = 512 * 1024;
const encodedLimit = 4 * Math.ceil(imageLimit / 3);
export const designRequestLimit = 3 * (encodedLimit + 32) + 48_000 + 12_000;

// Check the size advertised by the browser's raster export before passing it to
// a provider. No native image decoder or original file path is needed here.
function dimensions(bytes: Buffer, type: PromptImage['mediaType']) {
  if (type === 'image/png') {
    if (bytes.length >= 45 && bytes.toString('hex', 0, 16) === '89504e470d0a1a0a0000000d49484452'
      && bytes.toString('hex', bytes.length - 12) === '0000000049454e44ae426082')
      return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    return;
  }
  if (bytes.length < 14 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return;
  for (let i = 2; i + 4 <= bytes.length; ) {
    if (bytes[i++] !== 0xff) return;
    while (bytes[i] === 0xff) i++;
    const marker = bytes[i++];
    if (marker === 0xda || i + 2 > bytes.length) return;
    const size = bytes.readUInt16BE(i);
    if (size < 2 || i + size > bytes.length) return;
    if ([0xc0, 0xc1, 0xc2].includes(marker) && size >= 8)
      return [bytes.readUInt16BE(i + 5), bytes.readUInt16BE(i + 3)];
    i += size;
  }
}

function reference(url: unknown): PromptImage {
  const error = 'Choose a PNG or JPEG screenshot up to 1600 pixels per side and 512 KB.';
  if (typeof url !== 'string' || url.length > encodedLimit + 23) throw Error(error);
  const match = /^data:(image\/(?:png|jpeg));base64,/.exec(url);
  if (!match) throw Error(error);
  const mediaType = match[1] as PromptImage['mediaType'];
  const data = url.slice(match[0].length);
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > imageLimit || bytes.toString('base64') !== data ||
    !dimensions(bytes, mediaType)?.every(n => n > 0 && n <= 1600)) throw Error(error);
  return {mediaType, data};
}

export function designInput(references: unknown, notes: unknown): DesignInput | undefined {
  if (references !== undefined && (!Array.isArray(references) || references.length > 3))
    throw Error('Attach up to three screenshots.');
  if (notes !== undefined && (typeof notes !== 'string' || notes.length > 2000))
    throw Error('Keep design notes within 2,000 characters.');
  const images = references?.map(reference);
  const text = notes?.trim();
  if (images?.length || text) return {images: images?.length ? images : undefined, notes: text || undefined};
}
