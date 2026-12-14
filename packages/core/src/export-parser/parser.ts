import { parseCodeSection, parseTrigger } from '../cal-parser/parser';
import type { Span } from '../cal-parser/ast';
import { interpretObject } from './elements';
import {
  ExportParseResult,
  FieldNode,
  KeyNode,
  normalizeObjectType,
  ObjectNode,
  ParseDiagnostic,
  PropertyNode,
  RowNode,
  SectionNode,
} from './model';

/** Sections whose payload is not C/AL and is terminated by an END_OF_<NAME> marker (LNG-013). */
const PAYLOAD_SECTIONS = new Set(['RDLDATA', 'WORDLAYOUT']);

/** Section keywords recognised as nested sections inside rows (e.g. classic report SECTIONS). */
const KNOWN_SECTIONS = new Set([
  'OBJECT-PROPERTIES', 'PROPERTIES', 'FIELDS', 'KEYS', 'FIELDGROUPS', 'CODE', 'CONTROLS', 'DATAITEMS',
  'SECTIONS', 'REQUESTFORM', 'REQUESTPAGE', 'LABELS', 'ELEMENTS', 'EVENTS', 'MENUNODES', 'DATASET',
  'RDLDATA', 'WORDLAYOUT', 'ACTIONS', 'MENUITEMS', 'ORDERBY',
]);

/** `Name=`, also XMLport trigger names such as `Export::OnAfterGetRecord=`. */
const PROPERTY_START = /^[A-Za-z][A-Za-z0-9 \-]*?(?:::[A-Za-z][A-Za-z0-9]*)?=/;

class ExportScanner {
  i = 0;
  readonly diagnostics: ParseDiagnostic[] = [];
  structuralOnly = 0;
  payload = 0;
  private payloadDetail: Record<string, number> = {};
  /** Row nesting depth: FIELDS/KEYS are table definitions only at object level (depth 0). */
  private rowDepth = 0;
  /** Name of the section whose rows are being parsed. */
  private section = '';

  constructor(readonly text: string) {}

  get eof(): boolean {
    return this.i >= this.text.length;
  }

  error(message: string, start: number, end = start + 1, id = 'CAL0001'): void {
    this.diagnostics.push({ id, message, start, end: Math.min(Math.max(end, start), this.text.length), severity: 'error', category: 'core' });
  }

  skipWs(): void {
    while (this.i < this.text.length && /\s/.test(this.text[this.i])) this.i++;
  }

  skipInlineWs(): void {
    while (this.i < this.text.length && (this.text[this.i] === ' ' || this.text[this.i] === '\t')) this.i++;
  }

  expect(ch: string): boolean {
    this.skipWs();
    if (this.text[this.i] === ch) {
      this.i++;
      return true;
    }
    const found = this.eof ? 'end of file' : `'${this.text[this.i]}'`;
    this.error(`'${ch}' expected but found ${found}.`, this.i);
    return false;
  }

  lineEnd(from: number): number {
    let e = from;
    while (e < this.text.length && this.text[e] !== '\r' && this.text[e] !== '\n') e++;
    return e;
  }

  trimmedSpan(start: number, end: number): Span {
    let s = start;
    let e = end;
    while (s < e && /\s/.test(this.text[s])) s++;
    while (e > s && /\s/.test(this.text[e - 1])) e--;
    return { start: s, end: e };
  }

  // ---- objects --------------------------------------------------------------------------

  parseFile(): ExportParseResult {
    const objects: ObjectNode[] = [];
    this.skipWs();
    while (!this.eof) {
      if (!this.text.startsWith('OBJECT ', this.i)) {
        if (objects.length === 0) {
          this.diagnostics.push({
            id: 'CAL0003',
            message: 'File does not start with a C/AL object header (OBJECT <Type> <Id> <Name>).',
            start: this.i,
            end: this.lineEnd(this.i),
            severity: 'warning',
            category: 'core',
          });
        } else {
          this.error('Unexpected content after the end of the object.', this.i, this.lineEnd(this.i));
        }
        break;
      }
      const obj = this.parseObject();
      if (obj) objects.push(obj);
      else break;
      this.skipWs();
    }
    if (objects.length === 0 && this.diagnostics.length === 0) {
      this.diagnostics.push({ id: 'CAL0003', message: 'File is empty or contains only whitespace; it holds no C/AL object.', start: 0, end: 0, severity: 'warning', category: 'core' });
    }
    if (objects.length > 1) {
      for (const extra of objects.slice(1)) {
        this.error(
          `File contains more than one object (${objects.length}). Exactly one object per file is required; none of the objects in this file are indexed.`,
          extra.typeSpan.start - 'OBJECT '.length,
          extra.nameSpan.end,
          'CAL0002',
        );
      }
    }
    let structuralOnly = 0;
    let unanalysed = 0;
    const structuralDetail: Record<string, number> = {};
    for (const [k, v] of Object.entries(this.payloadDetail)) structuralDetail[k] = v;
    for (const obj of objects) {
      const r = interpretObject(obj);
      structuralOnly += r.structuralOnlySections;
      unanalysed += r.unanalysedProperties;
      for (const [k, v] of Object.entries(r.detail)) structuralDetail[k] = (structuralDetail[k] ?? 0) + v;
    }
    const seen = new Set<string>();
    const diagnostics = this.diagnostics.filter((d) => {
      const k = `${d.id}|${d.start}|${d.message}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    return { objects, diagnostics, structuralOnlySections: structuralOnly, payloadSections: this.payload, unanalysedProperties: unanalysed, structuralDetail };
  }

  /** Type of the object being parsed. */
  private objectType = '';

  private parseObject(): ObjectNode | undefined {
    const start = this.i;
    const lineEnd = this.lineEnd(start);
    const line = this.text.slice(start, lineEnd);
    // C/SIDE writes the header in square brackets when the name ends in blanks or holds special
    // characters: `OBJECT [XMLport 50000 Export Items ]` (0.3.5); a `]` in the name is doubled.
    const bracketed = /^OBJECT[ \t]+\[(\S+)[ \t]+(\d+)[ \t]+((?:[^\]]|\]\])*)\][ \t]*$/.exec(line);
    const m = bracketed ?? /^OBJECT[ \t]+(\S+)[ \t]+(\d+)[ \t]+(.*?)[ \t]*$/.exec(line);
    if (!m) {
      this.error('Malformed object header; expected OBJECT <Type> <Id> <Name>.', start, lineEnd);
      return undefined;
    }
    const typeStart = start + line.indexOf(m[1], 6);
    const idStart = line.indexOf(m[2], typeStart - start + m[1].length) + start;
    const nameStart = line.indexOf(m[3], idStart - start + m[2].length) + start;
    const type = normalizeObjectType(m[1]);
    this.objectType = type ?? '';
    if (!type) {
      this.error(`Unknown object type '${m[1]}'.`, typeStart, typeStart + m[1].length);
      return undefined;
    }
    this.i = lineEnd;
    const obj: ObjectNode = {
      type,
      rawType: m[1],
      typeSpan: { start: typeStart, end: typeStart + m[1].length },
      id: Number(m[2]),
      idSpan: { start: idStart, end: idStart + m[2].length },
      name: bracketed ? m[3].replace(/\]\]/g, ']') : m[3],
      nameSpan: { start: nameStart, end: nameStart + m[3].length },
      sections: [],
      elements: [],
      start,
      end: lineEnd,
    };
    if (!this.expect('{')) return obj;
    obj.sections = this.parseSectionList();
    this.expect('}');
    obj.end = this.i;
    return obj;
  }

  // ---- sections -------------------------------------------------------------------------

  private readSectionKeyword(): { name: string; span: Span } | undefined {
    const m = /^[A-Z][A-Z0-9\-]*/i.exec(this.text.slice(this.i, this.i + 64));
    if (!m) return undefined;
    const span = { start: this.i, end: this.i + m[0].length };
    this.i = span.end;
    return { name: m[0].toUpperCase(), span };
  }

  private looksLikeNestedSection(): boolean {
    const re = /([A-Z][A-Z0-9\-]*)\s*\{/iy;
    re.lastIndex = this.i;
    const m = re.exec(this.text);
    return !!m && KNOWN_SECTIONS.has(m[1].toUpperCase());
  }

  private parseSectionList(): SectionNode[] {
    const sections: SectionNode[] = [];
    while (true) {
      this.skipWs();
      if (this.eof || this.text[this.i] === '}') return sections;
      const kw = this.readSectionKeyword();
      if (!kw) {
        this.error(`Section keyword expected but found '${this.text[this.i]}'.`, this.i, this.lineEnd(this.i));
        this.i = this.text.length;
        return sections;
      }
      const section = this.parseSection(kw.name, kw.span);
      if (!section) {
        this.i = this.text.length;
        return sections;
      }
      sections.push(section);
    }
  }

  private parseSection(name: string, nameSpan: Span): SectionNode | undefined {
    const start = nameSpan.start;
    if (!this.expect('{')) return undefined;
    const base = { name, nameSpan, start };

    if (name === 'CODE') {
      const res = parseCodeSection(this.text, this.i, this.text.length);
      for (const e of res.errors) this.error(e.message, e.start, e.end, 'CAL0010');
      this.i = res.end;
      this.expect('}');
      return { ...base, kind: 'code', code: res.node, end: this.i, semanticSupport: 'supported' };
    }
    if (PAYLOAD_SECTIONS.has(name)) {
      const marker = `END_OF_${name}`;
      this.skipWs();
      if (this.text[this.i] === '}') {
        // empty payload block (`RDLDATA { }`), written by C/SIDE for reports without a layout
        this.i++;
        return { ...base, kind: 'payload', end: this.i, semanticSupport: 'supported' };
      }
      // C/SIDE does not always write the marker in upper case (`END_OF_RDLDatA` in NAV exports, 0.3.3)
      const re = new RegExp(marker, 'gi');
      re.lastIndex = this.i;
      const at = re.exec(this.text)?.index ?? -1;
      if (at < 0) {
        this.error(`Embedded ${name} payload is not terminated by ${marker}.`, start, nameSpan.end);
        return undefined;
      }
      this.i = at + marker.length;
      this.expect('}');
      this.payload++;
      const pk = `embedded ${name} payload (${this.objectType || 'object'})`;
      this.payloadDetail[pk] = (this.payloadDetail[pk] ?? 0) + 1;
      return { ...base, kind: 'payload', end: this.i, semanticSupport: 'payload' };
    }
    if (name === 'OBJECT-PROPERTIES' || name === 'PROPERTIES') {
      const properties = this.parsePropertyBlock();
      return { ...base, kind: 'properties', properties, end: this.i, semanticSupport: 'supported' };
    }
    this.skipWs();
    if (this.text[this.i] === '}') {
      this.i++;
      const top = this.rowDepth === 0;
      const kind = top && name === 'FIELDS' ? 'fields' : top && name === 'KEYS' ? 'keys' : 'rows';
      return { ...base, kind, rows: [], fields: kind === 'fields' ? [] : undefined, keys: kind === 'keys' ? [] : undefined, end: this.i, semanticSupport: kind === 'rows' && name !== 'FIELDGROUPS' ? 'structural-only' : 'supported' };
    }
    if (this.text[this.i] !== '{' && this.looksLikeNestedSection()) {
      const sections = this.parseSectionList();
      this.expect('}');
      return { ...base, kind: 'nested', sections, end: this.i, semanticSupport: 'structural-only' };
    }
    if (this.text[this.i] !== '{') {
      // e.g. a property-style block in a section we do not know yet
      const properties = this.parsePropertyBlock();
      this.structuralOnly++;
      return { ...base, kind: 'properties', properties, end: this.i, semanticSupport: 'structural-only' };
    }
    const outer = this.section;
    this.section = name;
    const rows = this.parseRows();
    this.section = outer;
    if (rows === undefined) return undefined;
    if (name === 'FIELDS' && this.rowDepth === 0) {
      const fields = rows.map((r) => this.toField(r)).filter((f): f is FieldNode => !!f);
      return { ...base, kind: 'fields', fields, rows, end: this.i, semanticSupport: 'supported' };
    }
    if (name === 'KEYS' && this.rowDepth === 0) {
      const keys = rows.map((r) => this.toKey(r)).filter((k): k is KeyNode => !!k);
      return { ...base, kind: 'keys', keys, rows, end: this.i, semanticSupport: 'supported' };
    }
    if (name !== 'FIELDGROUPS') this.structuralOnly++;
    return { ...base, kind: 'rows', rows, end: this.i, semanticSupport: name === 'FIELDGROUPS' ? 'supported' : 'structural-only' };
  }

  private parsePropertyBlock(): PropertyNode[] {
    const properties: PropertyNode[] = [];
    while (true) {
      this.skipWs();
      if (this.eof) {
        this.error("'}' expected but found end of file.", this.i);
        return properties;
      }
      if (this.text[this.i] === '}') {
        this.i++;
        return properties;
      }
      const prop = this.parseProperty(false);
      if (!prop) {
        // recover: skip to end of line
        this.i = Math.max(this.lineEnd(this.i), this.i + 1);
        continue;
      }
      properties.push(prop);
      this.skipWs();
      if (this.text[this.i] === ';') this.i++;
      else if (this.text[this.i] !== '}') this.error(`';' expected after property '${prop.name}'.`, this.i);
    }
  }

  private parseRows(): RowNode[] | undefined {
    const rows: RowNode[] = [];
    while (true) {
      this.skipWs();
      if (this.eof) {
        this.error("'}' expected but found end of file.", this.i);
        return undefined;
      }
      const c = this.text[this.i];
      if (c === '}') {
        this.i++;
        return rows;
      }
      if (c !== '{') {
        this.error(`'{' expected at start of a row but found '${c}'.`, this.i, this.lineEnd(this.i));
        return undefined;
      }
      const row = this.parseRow();
      if (!row) return undefined;
      rows.push(row);
    }
  }

  private parseRow(): RowNode | undefined {
    this.rowDepth++;
    try {
      return this.parseRowInner();
    } finally {
      this.rowDepth--;
    }
  }

  private parseRowInner(): RowNode | undefined {
    // Field rows `{ Id ; Enabled ; Name ; Type ; Properties }`: the name column may contain '='
    // (`Check = TRUE`), so the first four columns are always positional.
    const minColumns = this.rowDepth === 1 && this.section === 'FIELDS' ? 4 : 1;
    const start = this.i;
    this.i++; // '{'
    const row: RowNode = { columns: [], properties: [], nested: [], start, end: start };
    const columnSpans: Span[] = [];
    while (true) {
      this.skipWs();
      if (this.eof) {
        this.error("Row is not terminated by '}'.", start, start + 1);
        return undefined;
      }
      const c = this.text[this.i];
      if (c === '}') {
        this.i++;
        break;
      }
      if (c === ';') {
        // empty positional column
        if (row.properties.length === 0) {
          row.columns.push('');
          columnSpans.push({ start: this.i, end: this.i });
        }
        this.i++;
        continue;
      }
      const rest = this.text.slice(this.i, this.i + 80);
      if (this.looksLikeNestedSection()) {
        const kw = this.readSectionKeyword()!;
        const section = this.parseSection(kw.name, kw.span);
        if (!section) return undefined;
        row.nested.push(section);
        continue;
      }
      if (row.columns.length >= minColumns && PROPERTY_START.test(rest)) {
        const prop = this.parseProperty(true);
        if (!prop) return undefined;
        row.properties.push(prop);
        this.skipWs();
        if (this.text[this.i] === ';') this.i++;
        continue;
      }
      // positional column up to ';' or '}' (brackets protect GUIDs such as [{8E...}])
      const s = this.i;
      // A column in square brackets is quoted text up to the closing ']'; C/SIDE doubles a ']' inside
      // it: `[p_tag[alpha]]{0}]` is the field name `p_tag[alpha]{0}` (0.3.5).
      if (this.text[this.i] === '[') {
        let j = this.i + 1;
        while (j < this.text.length && this.text[j] !== '\r' && this.text[j] !== '\n') {
          if (this.text[j] === ']') {
            if (this.text[j + 1] === ']') {
              j += 2;
              continue;
            }
            break;
          }
          j++;
        }
        if (this.text[j] === ']') this.i = j + 1;
      }
      let bracket = 0;
      while (!this.eof) {
        const ch = this.text[this.i];
        if (ch === '[') bracket++;
        else if (ch === ']') bracket = Math.max(0, bracket - 1);
        else if (bracket === 0 && (ch === ';' || ch === '}')) break;
        else if (ch === '\r' || ch === '\n') {
          if (bracket > 0) break; // never let a stray bracket swallow lines
        }
        this.i++;
      }
      const span = this.trimmedSpan(s, this.i);
      row.columns.push(this.text.slice(span.start, span.end));
      columnSpans.push(span);
      if (this.text[this.i] === ';') this.i++;
    }
    row.end = this.i;
    (row as RowNode & { columnSpans: Span[] }).columnSpans = columnSpans;
    return row;
  }

  private parseProperty(inRow: boolean): PropertyNode | undefined {
    const nameStart = this.i;
    const eq = this.text.indexOf('=', this.i);
    const lineEnd = this.lineEnd(this.i);
    if (eq < 0 || eq > lineEnd) {
      this.error('Property of the form Name=Value expected.', this.i, lineEnd);
      return undefined;
    }
    const nameSpan = this.trimmedSpan(nameStart, eq);
    const name = this.text.slice(nameSpan.start, nameSpan.end);
    this.i = eq + 1;
    this.skipInlineWs();
    const valueStart = this.i;
    // embedded row block: ActionList=ACTIONS { ... }, MenuItems=MENUITEMS { ... }
    // (C/SIDE indents the opening brace deeply on the next line, so do not cut the lookahead short)
    const blockRe = /(ACTIONS|MENUITEMS)\s*\{/y;
    blockRe.lastIndex = this.i;
    const block = blockRe.exec(this.text);
    if (block) {
      const kwSpan = { start: this.i, end: this.i + block[1].length };
      this.i = kwSpan.end;
      const section = this.parseSection(block[1], kwSpan);
      if (!section) return undefined;
      return { name, nameSpan, value: block[1], valueSpan: kwSpan, section, start: nameStart, end: this.i };
    }
    // trigger code
    if (/^(BEGIN|VAR)\b/.test(this.text.slice(this.i, this.i + 6))) {
      const res = parseTrigger(this.text, this.i, this.text.length);
      for (const e of res.errors) this.error(e.message, e.start, e.end, 'CAL0010');
      this.i = res.end;
      return {
        name,
        nameSpan,
        value: this.text.slice(valueStart, this.i),
        valueSpan: { start: valueStart, end: this.i },
        trigger: res.node,
        start: nameStart,
        end: this.i,
      };
    }
    // A value in square brackets (CaptionML=[...], InitValue=[...]) is text up to the closing ']';
    // C/SIDE doubles a ']' inside it (`InitValue=[a[\]]b]` is `a[\]b`, 0.3.3).
    if (this.text[this.i] === '[') {
      let j = this.i + 1;
      while (j < this.text.length) {
        if (this.text[j] === ']') {
          if (this.text[j + 1] === ']') {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      if (j < this.text.length) this.i = j + 1;
    }
    let depthParen = 0;
    let depthBracket = 0;
    let inQuote = false;
    while (!this.eof) {
      const c = this.text[this.i];
      if (inQuote) {
        if (c === '"') inQuote = false;
        else if (c === '\r' || c === '\n') inQuote = false; // never let a stray quote swallow lines
      } else if (c === '"' && depthBracket === 0) inQuote = true; // quotes inside [...] are text: InitValue=[!"#$...[\]^_{|}~] (N5)
      else if (c === '[') depthBracket++;
      else if (c === ']') depthBracket = Math.max(0, depthBracket - 1);
      else if (depthBracket === 0) {
        // MenuSuite names are cut at a fixed length by C/SIDE (`Name=Resource Price Chg. (from Pric;`):
        // their parentheses need not balance, and no MenuSuite property spans lines.
        if (this.objectType === 'MenuSuite' && (c === '(' || c === ')')) {
          // plain text
        } else if (c === '(') depthParen++;
        else if (c === ')') depthParen = Math.max(0, depthParen - 1);
        else if (depthParen === 0 && (c === ';' || (inRow && c === '}'))) break;
        else if (!inRow && c === '}' && depthParen === 0) break;
      }
      this.i++;
    }
    const valueSpan = this.trimmedSpan(valueStart, this.i);
    return {
      name,
      nameSpan,
      value: this.text.slice(valueSpan.start, valueSpan.end),
      valueSpan,
      start: nameStart,
      end: valueSpan.end,
    };
  }

  // ---- row interpretation ---------------------------------------------------------------

  private toField(row: RowNode): FieldNode | undefined {
    const spans = (row as RowNode & { columnSpans: Span[] }).columnSpans;
    if (row.columns.length < 4 || !/^\d+$/.test(row.columns[0])) {
      this.error('Field row must have the form { Id ; Enabled ; Name ; Type ; Properties }.', row.start, row.start + 1);
      return undefined;
    }
    const dataType = row.columns[3];
    const tm = /^([A-Za-z]+?)(\d+)?$/.exec(dataType);
    const field: FieldNode = {
      id: Number(row.columns[0]),
      idSpan: spans[0],
      enabled: row.columns[1],
      // `[DELETEALL;]`: names with special characters are quoted in square brackets
      name: /^\[.*\]$/s.test(row.columns[2]) ? row.columns[2].slice(1, -1).replace(/\]\]/g, ']') : row.columns[2],
      nameSpan: /^\[.*\]$/s.test(row.columns[2]) ? { start: spans[2].start + 1, end: spans[2].end - 1 } : spans[2],
      dataType,
      dataTypeSpan: spans[3],
      baseType: (tm?.[1] ?? dataType).toUpperCase(),
      length: tm?.[2] ? Number(tm[2]) : undefined,
      properties: row.properties,
      start: row.start,
      end: row.end,
    };
    const opt = row.properties.find((p) => p.name.toLowerCase() === 'optionstring');
    if (opt) field.optionMembers = opt.value.replace(/^\[(.*)\]$/s, '$1').split(',');
    const fc = row.properties.find((p) => p.name.toLowerCase() === 'fieldclass');
    if (fc) field.fieldClass = fc.value;
    return field;
  }

  private toKey(row: RowNode): KeyNode | undefined {
    const spans = (row as RowNode & { columnSpans: Span[] }).columnSpans;
    // `{ No ; }`: a disabled key without fields (C/SIDE writes it so, 0.3.5) is kept without fields
    if (row.columns.length < 1 || (row.columns.length < 2 && row.properties.length > 0)) {
      this.error('Key row must have the form { Enabled ; Fields ; Properties }.', row.start, row.start + 1);
      return undefined;
    }
    return {
      enabled: row.columns[0],
      fields: (row.columns[1] ?? '').split(',').map((f) => f.trim()).filter(Boolean),
      fieldsSpan: spans[1] ?? { start: row.start, end: row.start },
      properties: row.properties,
      start: row.start,
      end: row.end,
    };
  }
}

/** Parse one decoded C/AL text export file (LNG-001, LNG-002, WS-003). */
export function parseExport(text: string): ExportParseResult {
  return new ExportScanner(text).parseFile();
}
