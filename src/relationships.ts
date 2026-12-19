export function parentValues(value: unknown): unknown[] {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) return [];
  return Array.isArray(value) ? [...value] : [value];
}

/** Accept Obsidian wiki links and standard Markdown links stored as YAML strings. */
export function linkTarget(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const input = value.trim();
  if (input.startsWith('[[') && input.endsWith(']]')) {
    return input.slice(2, -2).split('|', 1)[0].trim() || null;
  }
  const match = /^\[(?:\\.|[^\]\\])*\]\((.*)\)$/u.exec(input);
  if (!match) return null;
  let target = match[1].trim();
  if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1);
  if (!target || /^[a-z][a-z\d+.-]*:/i.test(target) || target.startsWith('//')) return null;
  try { return decodeURIComponent(target); } catch { return target; }
}

type ResolveParent = (value: unknown) => string | null;

export function appendParent(
  previous: unknown, parentPath: string, newLink: string, resolve: ResolveParent, asText = false,
): unknown {
  const values = parentValues(previous);
  if (!Array.isArray(previous) && values.length && typeof previous !== 'string') {
    throw new Error('上级属性须为链接文本或列表。请先检查该属性。 / The parent property must be a link string or a list. Check the property and try again.');
  }
  if (values.some(value => value === newLink || resolve(value) === parentPath)) return previous;
  values.push(newLink);
  return asText && values.length === 1 ? values[0] : values;
}

export function removeParent(previous: unknown, parentPath: string, resolve: ResolveParent, asText = false): unknown {
  const values = parentValues(previous);
  const remaining = values.filter(value => resolve(value) !== parentPath);
  if (values.length === remaining.length) return previous;
  if (!remaining.length) return undefined;
  return asText && remaining.length === 1 ? remaining[0] : remaining;
}

/** The parent may be displayed under several other notes. Traverse its actual ancestors. */
export async function wouldMakeCycle(
  childPath: string, parentPath: string, readParents: (id: string) => Promise<readonly string[]>,
): Promise<boolean> {
  const visited = new Set<string>();
  const pending = [parentPath];
  while (pending.length) {
    const path = pending.pop()!;
    if (path === childPath) return true;
    if (visited.has(path)) continue;
    visited.add(path);
    for (const id of await readParents(path)) {
      if (!visited.has(id)) pending.push(id);
    }
  }
  return false;
}

export class SerialOperations {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(action: () => Promise<T>): Promise<T> {
    const current = this.tail.then(action);
    this.tail = current.catch(() => undefined);
    return current;
  }
}
