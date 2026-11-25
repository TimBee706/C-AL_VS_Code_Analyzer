/** Zero-based LSP-compatible position; `character` counts UTF-16 code units (CLI-008). */
export interface Position {
  line: number;
  character: number;
}

/** Range with exclusive end. */
export interface Range {
  start: Position;
  end: Position;
}

/**
 * Maps between UTF-16 offsets and line/character positions. Recognises CRLF, LF and lone CR
 * as line terminators without normalising the text (WS-009).
 */
export class LineMap {
  private readonly lineStarts: number[];

  constructor(private readonly text: string) {
    const starts = [0];
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c === 13 /* \r */) {
        if (text.charCodeAt(i + 1) === 10) i++;
        starts.push(i + 1);
      } else if (c === 10 /* \n */) {
        starts.push(i + 1);
      }
    }
    this.lineStarts = starts;
  }

  get lineCount(): number {
    return this.lineStarts.length;
  }

  get length(): number {
    return this.text.length;
  }

  positionAt(offset: number): Position {
    if (offset < 0 || offset > this.text.length || !Number.isInteger(offset)) {
      throw new RangeError(`Offset ${offset} outside document of length ${this.text.length}`);
    }
    let lo = 0;
    let hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo, character: offset - this.lineStarts[lo] };
  }

  offsetAt(position: Position): number {
    if (position.line < 0 || position.line >= this.lineStarts.length) {
      throw new RangeError(`Line ${position.line} outside document with ${this.lineStarts.length} lines`);
    }
    const start = this.lineStarts[position.line];
    const end = this.lineEndOffset(position.line);
    const offset = start + position.character;
    if (position.character < 0 || offset > end) {
      throw new RangeError(`Character ${position.character} outside line ${position.line}`);
    }
    return offset;
  }

  /** Offset of the end of line content (before its terminator). */
  lineEndOffset(line: number): number {
    const next = line + 1 < this.lineStarts.length ? this.lineStarts[line + 1] : this.text.length;
    let end = next;
    if (end > this.lineStarts[line] && this.text.charCodeAt(end - 1) === 10) end--;
    if (end > this.lineStarts[line] && this.text.charCodeAt(end - 1) === 13) end--;
    return end;
  }

  rangeOf(start: number, end: number): Range {
    return { start: this.positionAt(start), end: this.positionAt(end) };
  }
}
