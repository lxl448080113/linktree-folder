import { fold, tagKey } from './graph.ts';
import type { Note } from './graph.ts';

interface Term {
  field: 'any' | 'file' | 'tag' | 'path' | 'content' | 'property';
  value: string;
  negative: boolean;
}

export interface Query {
  groups: Term[][];
  usesContent: boolean;
}

/** Plain words use AND. OR separates groups. Quotes keep a phrase together. */
export function parseQuery(text: string): Query {
  const groups: Term[][] = [[]];
  const tokens = /(?:[^\s"]+|"(?:[^"\\]|\\.)*")+/g;
  for (let match; (match = tokens.exec(text));) {
    const raw = match[0];
    if (raw === 'OR') {
      if (groups[groups.length - 1].length) groups.push([]);
      continue;
    }
    const negative = raw.startsWith('-') && raw.length > 1;
    const token = negative ? raw.slice(1) : raw;
    const field = /^(file|path|tag|content|property):(.+)$/i.exec(token);
    const fieldName = field ? field[1].toLowerCase() as Term['field'] : 'any';
    const value = fold((field?.[2] ?? token).replace(/"/g, ''));
    if (value) groups[groups.length - 1].push({ field: fieldName, value, negative });
  }
  const nonempty = groups.filter(group => group.length);
  return { groups: nonempty, usesContent: nonempty.some(group => group.some(term => term.field === 'content')) };
}

function propertyMatches(note: Note, expression: string): boolean {
  const separator = expression.indexOf('=');
  const name = fold(separator < 0 ? expression : expression.slice(0, separator));
  const desired = separator < 0 ? null : fold(expression.slice(separator + 1));
  for (const [key, value] of Object.entries(note.properties)) {
    if (fold(key) !== name) continue;
    if (desired === null) return true;
    return (Array.isArray(value) ? value : [value]).some(item =>
      (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') && fold(String(item)) === desired);
  }
  return false;
}

export function matches(note: Note, query: Query, content = ''): boolean {
  const title = fold(note.title);
  const filename = fold(note.filename);
  const path = fold(note.path);
  const body = query.usesContent ? content.toLowerCase() : '';
  return query.groups.length === 0 || query.groups.some(group => group.every(term => {
    let found: boolean;
    if (term.field === 'file') found = title.includes(term.value) || filename.includes(term.value);
    else if (term.field === 'path') found = path.includes(term.value);
    else if (term.field === 'tag') {
      const tag = tagKey(term.value);
      found = note.tags.some(actual => actual === tag || actual.startsWith(tag + '/'));
    } else if (term.field === 'content') found = body.includes(term.value);
    else if (term.field === 'property') found = propertyMatches(note, term.value);
    else found = title.includes(term.value) || filename.includes(term.value) || path.includes(term.value) ||
      note.tags.some(tag => tag.includes(tagKey(term.value)));
    return term.negative ? !found : found;
  }));
}
