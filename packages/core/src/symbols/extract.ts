import type { TypeRef, VariableDecl, ProcedureDecl } from '../cal-parser/ast';
import { normalizeObjectType, ObjectNode } from '../export-parser/model';
import type { SourceFile } from '../source-model/source-file';
import { FieldSymbol, objectKey, ObjectSymbol, ProcedureSymbol, TypeInfo, VariableSymbol } from './model';
import { objectRefsOf } from './object-refs';

export function typeInfoFromRef(ref: TypeRef): TypeInfo {
  switch (ref.name) {
    case 'RECORD':
      return { kind: 'record', tableId: ref.objectRef?.id, tableName: ref.objectRef?.name, temporary: ref.temporary };
    case 'CODEUNIT':
    case 'PAGE':
    case 'REPORT':
    case 'XMLPORT':
    case 'QUERY':
    case 'FORM':
    case 'DATAPORT': {
      const objectType = normalizeObjectType(ref.name)!;
      return { kind: 'object', objectType, id: ref.objectRef?.id, name: ref.objectRef?.name };
    }
    case 'DOTNET':
    case 'AUTOMATION':
    case 'OCX':
      return { kind: 'external', name: ref.name, detail: ref.objectRef?.name };
    case 'VARIANT':
    case 'RECORDREF':
    case 'FIELDREF':
    case 'KEYREF':
      return { kind: 'external', name: ref.name };
    case 'OPTION':
      return { kind: 'option', members: ref.optionMembers ?? [] };
    case 'ARRAY':
      return { kind: 'array', dimensions: ref.dimensions ?? [], element: ref.elementType ? typeInfoFromRef(ref.elementType) : { kind: 'unknown' } };
    case 'UNKNOWN':
      return { kind: 'unknown', reason: 'unparsed type' };
    default:
      return { kind: 'simple', name: ref.name, length: ref.length };
  }
}

export function formatType(t: TypeInfo | undefined): string {
  if (!t) return 'unknown';
  switch (t.kind) {
    case 'record':
      return `${t.temporary ? 'TEMPORARY ' : ''}Record ${t.tableId ?? t.tableName ?? '?'}`;
    case 'object':
      return `${t.objectType} ${t.id ?? t.name ?? '?'}`;
    case 'external':
      return t.detail ? `${t.name} ${t.detail}` : t.name;
    case 'option':
      return `Option (${t.members.join(',')})`;
    case 'array':
      return `ARRAY [${t.dimensions.join(',')}] OF ${formatType(t.element)}`;
    case 'simple':
      return t.length !== undefined ? `${t.name}[${t.length}]` : t.name;
    default:
      return 'unknown';
  }
}

/** Type info for a table field data type such as `Code20` or `Option`. */
export function typeInfoFromField(f: FieldSymbol): TypeInfo {
  const upper = f.dataType.toUpperCase();
  if (upper === 'OPTION') return { kind: 'option', members: f.optionMembers ?? [] };
  const m = /^([A-Z]+?)(\d+)?$/.exec(upper);
  return { kind: 'simple', name: m?.[1] ?? upper, length: m?.[2] ? Number(m[2]) : undefined };
}

function variableSymbol(file: SourceFile, parentId: string, v: VariableDecl): VariableSymbol {
  return {
    symbolId: `${parentId}/var:${v.name.name.toUpperCase()}`,
    name: v.name.name,
    exportId: v.exportId,
    typeText: v.type.raw,
    type: typeInfoFromRef(v.type),
    byRef: v.byRef || undefined,
    location: { uri: file.uri, range: file.lineMap.rangeOf(v.name.start, v.name.end) },
  };
}

export function procedureSymbol(file: SourceFile, objectId: string, p: ProcedureDecl): ProcedureSymbol {
  const symbolId = `${objectId}/proc:${p.name.name.toUpperCase()}`;
  // [TryFunction] without a declared return value returns a Boolean implicitly (0.3.5)
  const tryFunction = !p.returnType && p.attributes.some((a) => a.name.toUpperCase() === 'TRYFUNCTION');
  return {
    symbolId,
    name: p.name.name,
    exportId: p.exportId,
    local: p.local,
    kind: p.kind,
    parameters: p.parameters.map((v) => variableSymbol(file, symbolId, v)),
    returnTypeText: p.returnType?.raw ?? (tryFunction ? 'Boolean' : undefined),
    returnType: p.returnType ? typeInfoFromRef(p.returnType) : tryFunction ? { kind: 'simple', name: 'BOOLEAN' } : undefined,
    attributes: p.attributes.map((a) => a.raw),
    location: { uri: file.uri, range: file.lineMap.rangeOf(p.name.start, p.name.end) },
  };
}

export { variableSymbol };

/** Declarations of one object (PKG-005 phase 1: collect declarations before binding). */
export function extractObjectSymbol(file: SourceFile, node: ObjectNode, hadSyntaxErrors: boolean): ObjectSymbol {
  const key = objectKey(node.type, node.id);
  const symbolId = key;
  const sym: ObjectSymbol = {
    key,
    symbolId,
    type: node.type,
    id: node.id,
    name: node.name,
    uri: file.uri,
    relativePath: file.relativePath,
    location: { uri: file.uri, range: file.lineMap.rangeOf(node.nameSpan.start, node.nameSpan.end) },
    properties: {},
    fields: [],
    procedures: [],
    globals: [],
    elements: [],
    extraction: 'complete',
    extractionNotes: [],
  };
  for (const section of node.sections) {
    if (section.kind === 'properties' && section.name === 'PROPERTIES') {
      for (const p of section.properties ?? []) {
        if (!p.trigger) sym.properties[p.name] = p.value;
      }
    }
    if (section.kind === 'fields') {
      for (const f of section.fields ?? []) {
        sym.fields.push({
          symbolId: `${symbolId}/field:${f.id}`,
          id: f.id,
          name: f.name,
          dataType: f.dataType,
          length: f.length,
          optionMembers: f.optionMembers,
          fieldClass: f.fieldClass,
          location: { uri: file.uri, range: file.lineMap.rangeOf(f.nameSpan.start, f.nameSpan.end) },
        });
      }
    }
    if (section.kind === 'code' && section.code) {
      for (const v of section.code.variables) sym.globals.push(variableSymbol(file, symbolId, v));
      for (const p of section.code.procedures) sym.procedures.push(procedureSymbol(file, symbolId, p));
    }
    if (section.semanticSupport === 'structural-only') {
      sym.extraction = 'partial';
      sym.extractionNotes.push(`Section ${section.name} is preserved structurally; its declarations are not extracted.`);
    }
  }
  node.elements.forEach((el, i) => {
    const ref = objectRefsOf(el.properties, node.type)[0];
    const span = el.nameSpan ?? { start: el.start, end: el.start + 1 };
    sym.elements.push({
      symbolId: `${symbolId}/${el.kind}:${el.id ?? i}`,
      kind: el.kind,
      elementType: el.elementType,
      id: el.id,
      indent: el.indent,
      name: el.name,
      section: el.section,
      objectRef: ref ? { type: ref.type, id: ref.id, name: ref.name } : undefined,
      ...(node.type === 'Query' && el.kind !== 'dataItem' && !el.name?.trim() ? queryColumnSource(el.properties) : {}),
      location: { uri: file.uri, range: file.lineMap.rangeOf(span.start, span.end) },
    });
  });
  if (hadSyntaxErrors) {
    sym.extraction = 'partial';
    sym.extractionNotes.push('Syntax errors in this file; declarations may be incomplete.');
  }
  // Classic client objects: structure is extracted, client-dependent semantics are not (§3.1).
  if (node.type === 'Form' || node.type === 'Dataport') {
    sym.extractionNotes.push(`${node.type} objects: classic-client semantics are not modelled.`);
  }
  return sym;
}

/** DataSource and Method of an unnamed query column (its name is derived from them). */
function queryColumnSource(props: { name: string; value: string }[]): { dataSource?: string; method?: string } {
  const get = (n: string) => props.find((p) => p.name.toUpperCase() === n)?.value?.trim() || undefined;
  return { dataSource: get('DATASOURCE'), method: get('METHOD') };
}
