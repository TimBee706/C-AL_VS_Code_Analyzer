// Adding the calcheck build task to .vscode/tasks.json without touching anything else (UX-012).
// No `vscode` import: unit-tested with Vitest.

export type DefaultBuildPlan =
  | { status: 'create' | 'add-default' | 'add-not-default'; text: string; existingDefault?: string }
  | { status: 'already-present' }
  | { status: 'unparsable'; reason: string };

export const CALCHECK_BUILD_TASK = { type: 'calcheck', command: 'build', label: 'calcheck: build' } as const;

/** Replaces comments with spaces (offsets stay valid); strings are respected. */
export function blankComments(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && text[i + 1] === '/') {
      let j = i;
      while (j < text.length && text[j] !== '\n') j++;
      out += ' '.repeat(j - i);
      i = j;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      const j = end < 0 ? text.length : end + 2;
      out += text.slice(i, j).replace(/[^\n]/g, ' ');
      i = j;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** JSONC → value: comments and trailing commas (as VS Code allows them) are tolerated. */
export function parseJsonc(text: string): unknown {
  return JSON.parse(blankComments(text.replace(/^﻿/, '')).replace(/,(\s*[}\]])/g, ' $1'));
}

interface TaskLike {
  type?: string;
  command?: string;
  label?: string;
  group?: string | { kind?: string; isDefault?: boolean | string };
}

const isDefaultBuild = (t: TaskLike) => typeof t.group === 'object' && t.group?.kind === 'build' && (t.group.isDefault === true || typeof t.group.isDefault === 'string');

function taskText(isDefault: boolean, indent: string): string {
  const body = { ...CALCHECK_BUILD_TASK, group: isDefault ? { kind: 'build', isDefault: true } : 'build', problemMatcher: ['$calcheck'] };
  return JSON.stringify(body, null, 2).replace(/\n/g, `\n${indent}`);
}

/**
 * Plans the change to tasks.json. Existing tasks, comments and formatting are kept: the new task
 * is inserted as text at the start of the `tasks` array. An existing default build task stays the
 * default; then the calcheck task is only added to the build group.
 */
export function planDefaultBuildTask(existing: string | undefined): DefaultBuildPlan {
  if (existing === undefined || existing.trim() === '') {
    const text = `{\n  "version": "2.0.0",\n  "tasks": [\n    ${taskText(true, '    ')}\n  ]\n}\n`;
    return { status: 'create', text };
  }
  let parsed: { version?: string; tasks?: TaskLike[] };
  try {
    parsed = parseJsonc(existing) as typeof parsed;
  } catch (e) {
    return { status: 'unparsable', reason: (e as Error).message };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { status: 'unparsable', reason: 'tasks.json is not a JSON object.' };
  if (parsed.tasks !== undefined && !Array.isArray(parsed.tasks)) return { status: 'unparsable', reason: '"tasks" is not an array.' };
  const tasks = parsed.tasks ?? [];
  if (tasks.some((t) => t && t.type === 'calcheck' && t.command === 'build')) return { status: 'already-present' };
  const other = tasks.find((t) => t && isDefaultBuild(t));
  const isDefault = !other;
  const status = isDefault ? 'add-default' : 'add-not-default';
  const existingDefault = other ? other.label ?? (typeof other.command === 'string' ? other.command : other.type) : undefined;

  const blank = blankComments(existing);
  const tasksKey = findTopLevelKey(blank, 'tasks');
  if (tasksKey === undefined) {
    // no "tasks" yet: insert it after the opening brace of the root object
    const open = blank.indexOf('{');
    const insert = `\n  "tasks": [\n    ${taskText(isDefault, '    ')}\n  ],`;
    const hasOtherKeys = /"/.test(blank.slice(open + 1, blank.lastIndexOf('}')));
    return { status, existingDefault, text: existing.slice(0, open + 1) + (hasOtherKeys ? insert : insert.slice(0, -1)) + existing.slice(open + 1) };
  }
  const bracket = blank.indexOf('[', tasksKey);
  const afterBracket = blank.slice(bracket + 1);
  const empty = /^\s*\]/.test(afterBracket);
  const lineStart = existing.lastIndexOf('\n', tasksKey) + 1;
  const keyIndent = /^[ \t]*/.exec(existing.slice(lineStart))![0];
  const itemIndent = keyIndent + '  ';
  const insert = `\n${itemIndent}${taskText(isDefault, itemIndent)}${empty ? `\n${keyIndent}` : ','}`;
  let rest = existing.slice(bracket + 1);
  if (empty) rest = rest.replace(/^\s*/, '');
  return { status, existingDefault, text: existing.slice(0, bracket + 1) + insert + rest };
}

/** Offset of `"key"` at nesting depth 1 of the root object (text without comments). */
function findTopLevelKey(blank: string, key: string): number | undefined {
  let depth = 0;
  for (let i = 0; i < blank.length; i++) {
    const c = blank[i];
    if (c === '"') {
      let j = i + 1;
      while (j < blank.length && blank[j] !== '"') j += blank[j] === '\\' ? 2 : 1;
      if (depth === 1 && blank.slice(i + 1, j) === key && /^\s*:/.test(blank.slice(j + 1))) return i;
      i = j;
    } else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') depth--;
  }
  return undefined;
}
