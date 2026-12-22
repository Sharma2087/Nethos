// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

export const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const unsafe = /^(?:constructor|prototype|__proto__|authorization|headers?|cookies?|credentials?|password|passphrase|secret|token|(?:access|refresh|auth|bearer|api)[-_ ]?(?:key|token)|client[-_ ]?secret|private[-_ ]?key)$/i;
const types = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']);
const limits = ['minimum','maximum','exclusiveMinimum','exclusiveMaximum','minLength','maxLength','minItems','maxItems','minProperties','maxProperties'];
const known = new Set(['type','properties','required','items','additionalProperties','enum','const','anyOf','oneOf','allOf','title','description','default','examples','deprecated','readOnly','writeOnly','$schema','$comment',...limits]);

/** A bounded result shape, never examples, field defaults, or records. */
export function outputFields(schema: unknown): string[] | undefined {
  const names:string[]=[];
  let remaining=250;
  function visit(value:unknown,prefix:string,depth:number) {
    if (!object(value) || depth>6 || --remaining<0) return;
    if (object(value.items)) visit(value.items,prefix+'[]',depth+1);
    if (!object(value.properties)) return;
    for (const [key,prop] of Object.entries(value.properties)) {
      if (names.length>=60 || remaining<0) break;
      if (!/^[a-zA-Z_][\w-]{0,63}$/.test(key) || unsafe.test(key) || !object(prop) || prop.writeOnly===true) continue;
      const path=prefix ? prefix+'.'+key : key;
      if (path.length>180) continue;
      names.push(path);
      visit(prop,path,depth+1);
    }
  }
  visit(schema,'',0);
  return names.length ? names : undefined;
}

/** Refuse uncheckable input contracts, including patterns, external schema references and credential inputs. */
export function supportedWidgetInput(schema: unknown, depth = 0): boolean {
  if (!object(schema) || depth > 10 || Object.keys(schema).some(k => !known.has(k))) return false;
  if (depth === 0 && schema.type !== 'object') return false;
  const type = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  if (type.some(t => typeof t !== 'string' || !types.has(t)) || schema.writeOnly === true) return false;
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || schema.enum.length > 200)) return false;
  if (schema.required !== undefined && (!Array.isArray(schema.required) ||
      !schema.required.every(k => typeof k === 'string' && !unsafe.test(k)))) return false;
  if (schema.properties !== undefined && (!object(schema.properties) || Object.keys(schema.properties).length > 150 ||
      !Object.entries(schema.properties).every(([k,v]) => !unsafe.test(k) && supportedWidgetInput(v, depth + 1)))) return false;
  if (schema.items !== undefined && !supportedWidgetInput(schema.items, depth + 1)) return false;
  if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== 'boolean' && !supportedWidgetInput(schema.additionalProperties, depth + 1)) return false;
  for (const key of ['anyOf','oneOf','allOf']) {
    const branches = schema[key];
    if (branches !== undefined && (!Array.isArray(branches) || !branches.length || branches.length > 12 ||
        !branches.every(b => supportedWidgetInput(b, depth + 1)))) return false;
  }
  return limits.every(k => schema[k] === undefined || typeof schema[k] === 'number' && Number.isFinite(schema[k]));
}

/** Order-independent serialization for bounded JSON returned by the host. */
export function canonical(v: unknown, depth = 0): string {
  if (depth > 24) throw new Error('The source returned deeply nested data.');
  if (Array.isArray(v)) return '[' + v.map(i => canonical(i, depth + 1)).join(',') + ']';
  if (object(v)) return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k], depth + 1)).join(',') + '}';
  return JSON.stringify(v) ?? 'null';
}

export function validateWidgetArguments(value: unknown, schema: Record<string, unknown>) {
  if (!object(value)) throw new Error('Tool filters must be an object.');
  if (Buffer.byteLength(canonical(value)) > 16 * 1024) throw new Error('Tool filters are too large.');
  let budget = 10_000;
  const scan = (v: unknown, depth: number): boolean => {
    if (--budget < 0 || depth > 10) return false;
    if (object(v)) return Object.entries(v).every(([k, item]) => !unsafe.test(k) && scan(item, depth + 1));
    if (Array.isArray(v)) return v.length <= 200 && v.every(item => scan(item, depth + 1));
    return v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));
  };
  if (!scan(value, 0)) throw new Error('Tool filters contain an unsupported field or value.');
  const matches = (v: unknown, s: Record<string, unknown>): boolean => {
    if (--budget < 0) return false;
    const kinds = Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
    const kind = Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v;
    if (kinds.length && !kinds.includes(kind) && !(kinds.includes('integer') && Number.isInteger(v))) return false;
    if ('const' in s && canonical(s.const) !== canonical(v)) return false;
    if (Array.isArray(s.enum) && !s.enum.some(item => canonical(item) === canonical(v))) return false;
    const inside = (n: number, min: unknown, max: unknown) => !(typeof min === 'number' && n < min || typeof max === 'number' && n > max);
    if (typeof v === 'number' && (!inside(v, s.minimum, s.maximum) ||
        typeof s.exclusiveMinimum === 'number' && v <= s.exclusiveMinimum ||
        typeof s.exclusiveMaximum === 'number' && v >= s.exclusiveMaximum)) return false;
    if (typeof v === 'string' && !inside([...v].length, s.minLength, s.maxLength)) return false;
    if (Array.isArray(v) && (!inside(v.length, s.minItems, s.maxItems) ||
        object(s.items) && !v.every(i => matches(i, s.items as Record<string, unknown>)))) return false;
    if (object(v)) {
      if (!inside(Object.keys(v).length, s.minProperties, s.maxProperties) ||
          Array.isArray(s.required) && !s.required.every(k => Object.hasOwn(v, k))) return false;
      for (const [key, item] of Object.entries(v)) {
        const prop = object(s.properties) && Object.hasOwn(s.properties, key) ? s.properties[key] : undefined;
        if (prop) { if (!matches(item, prop as Record<string, unknown>)) return false; }
        else if (object(s.additionalProperties)) { if (!matches(item, s.additionalProperties)) return false; }
        else if (s.additionalProperties === false || s.type === 'object') return false; // Only bind named root fields.
      }
    }
    if (Array.isArray(s.allOf) && !s.allOf.every(b => matches(v,b))) return false;
    if (Array.isArray(s.anyOf) && !s.anyOf.some(b => matches(v,b))) return false;
    if (Array.isArray(s.oneOf) && s.oneOf.filter(b => matches(v,b)).length !== 1) return false;
    return true;
  };
  if (!matches(value, schema)) throw new Error('Tool filters do not match the current source fields.');
}
