import { describe, expect, it } from 'vitest';
import { lex, parseCodeSection, parseTrigger } from '@cal-workbench/core';

describe('C/AL lexer', () => {
  it('tokenises quoted identifiers, strings with escapes, date/time literals and comments', () => {
    const { tokens, errors } = lex(`"No." := 'it''s'; d := 010118D; t := 0T; dt := 0DT; { brace } // line\n x /* block */ := 1.5;`);
    expect(errors).toEqual([]);
    const kinds = tokens.map((t) => `${t.kind}:${t.value}`);
    expect(kinds).toContain('quotedIdentifier:No.');
    expect(kinds).toContain("string:it's");
    expect(kinds).toContain('dateLiteral:010118D');
    expect(kinds).toContain('timeLiteral:0T');
    expect(kinds).toContain('dateTimeLiteral:0DT');
    expect(kinds).toContain('number:1.5');
    expect(kinds.filter((k) => k.startsWith('identifier'))).toEqual(['identifier:D', 'identifier:T', 'identifier:DT', 'identifier:X']);
  });

  it('distinguishes the range operator from decimals', () => {
    const { tokens } = lex('1..10');
    expect(tokens.map((t) => t.text)).toEqual(['1', '..', '10', '']);
  });
});

describe('C/AL parser', () => {
  it('parses a trigger and stops right after its END', () => {
    const src = `BEGIN IF a THEN b := 1 ELSE c; END;\n  CaptionML=ENU=x }`;
    const r = parseTrigger(src, 0, src.length);
    expect(r.errors).toEqual([]);
    expect(src.slice(0, r.end)).toBe('BEGIN IF a THEN b := 1 ELSE c; END');
  });

  it('parses procedures, VAR blocks, parameters, return values and attributes', () => {
    const src = `
    VAR
      Cust@1000 : TEMPORARY Record 18;
      Arr@1001 : ARRAY [10] OF Integer;
      Opt@1002 : 'A,B,C';
      Net@1003 : DotNet "'mscorlib'.System.String" RUNONCLIENT;
      Txt@1004 : TextConst 'DEU=Hallo;ENU=Hello';

    [External]
    LOCAL PROCEDURE Foo@1(VAR Rec@1000 : Record 36;Qty@1001 : Decimal) Result : Boolean;
    VAR
      i@1002 : Integer;
    BEGIN
      FOR i := 1 TO 10 DO
        CASE i OF
          1, 2: EXIT(TRUE);
          3..5: Qty += 1;
        ELSE
          WHILE NOT Rec.ISEMPTY DO Rec.NEXT;
        END;
      REPEAT UNTIL i IN [1, 2..3];
      WITH Rec DO SETRANGE("No.", '1');
    END;

    BEGIN
    {
      documentation with a { brace
    }
    END.
  }`;
    const r = parseCodeSection(src, 0, src.length);
    expect(r.errors).toEqual([]);
    const cs = r.node;
    expect(cs.variables.map((v) => [v.name.name, v.exportId, v.type.name])).toEqual([
      ['Cust', 1000, 'RECORD'],
      ['Arr', 1001, 'ARRAY'],
      ['Opt', 1002, 'OPTION'],
      ['Net', 1003, 'DOTNET'],
      ['Txt', 1004, 'TEXTCONST'],
    ]);
    expect(cs.variables[0].type.temporary).toBe(true);
    expect(cs.variables[0].type.objectRef?.id).toBe(18);
    expect(cs.variables[2].type.optionMembers).toEqual(['A', 'B', 'C']);
    expect(cs.variables[3].type.modifiers).toEqual(['RUNONCLIENT']);
    const p = cs.procedures[0];
    expect(p.local).toBe(true);
    expect(p.attributes[0].name).toBe('External');
    expect(p.parameters.map((x) => [x.name.name, x.byRef])).toEqual([
      ['Rec', true],
      ['Qty', false],
    ]);
    expect(p.returnName?.name).toBe('Result');
    expect(p.returnType?.name).toBe('BOOLEAN');
    expect(cs.documentation).toBeDefined();
    expect(src.slice(r.end - 4, r.end)).toBe('END.');
  });

  it('recovers locally from a broken statement (LNG-016)', () => {
    const src = `BEGIN a := ; b := 2; IF THEN; c := 3; END`;
    const r = parseTrigger(src, 0, src.length);
    expect(r.errors.length).toBeGreaterThan(0);
    const stmts = r.node.body!.statements;
    expect(stmts.some((s) => s.kind === 'assign' && s.target.kind === 'ident' && s.target.name === 'c')).toBe(true);
    expect(src.slice(0, r.end)).toBe(src);
  });

  it('does not hang or overflow on deeply nested input', () => {
    const deep = 'BEGIN x := ' + '('.repeat(5000) + '1' + ')'.repeat(5000) + '; END';
    const r = parseTrigger(deep, 0, deep.length);
    expect(r.errors.some((e) => /too deep/.test(e.message))).toBe(true);
  });
});
