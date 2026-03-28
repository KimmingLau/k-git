export interface SideBySideRow {
  leftLineNum?: number;
  leftContent?: string;
  leftType?: 'context' | 'removed';
  rightLineNum?: number;
  rightContent?: string;
  rightType?: 'context' | 'added';
  isFirstOfChunk?: boolean;
}

export interface SideBySideHunk {
  id: number;
  header: string;
  oldStart: number;
  newStart: number;
  rows: SideBySideRow[];
  rawLines: string[];
}

export function parseDiff(raw: string): SideBySideHunk[] {
  const lines = raw.split('\n');
  const hunks: SideBySideHunk[] = [];
  let hunkId = 0;

  let i = 0;

  // Skip file header lines
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('@@')) break;
    i++;
  }

  while (i < lines.length) {
    const line = lines[i];

    if (line.startsWith('@@')) {
      // Parse hunk header: @@ -oldStart,oldCount +newStart,newCount @@
      const match = line.match(/^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/);
      const oldStart = match ? parseInt(match[1]) : 1;
      const newStart = match ? parseInt(match[2]) : 1;

      i++;

      // Collect all lines for this hunk
      const hunkLines: string[] = [];
      while (i < lines.length && !lines[i].startsWith('@@') && !lines[i].startsWith('diff ')) {
        hunkLines.push(lines[i]);
        i++;
      }

      const rows = buildRows(hunkLines, oldStart, newStart);

      hunks.push({
        id: hunkId++,
        header: line,
        oldStart,
        newStart,
        rows,
        rawLines: hunkLines,
      });
    } else {
      i++;
    }
  }

  return hunks;
}

function buildRows(
  lines: string[],
  oldStart: number,
  newStart: number
): SideBySideRow[] {
  const rows: SideBySideRow[] = [];
  let oldLn = oldStart;
  let newLn = newStart;

  const removedBuf: { content: string; ln: number }[] = [];
  const addedBuf: { content: string; ln: number }[] = [];

  // true = the next change group is the first change in this hunk
  let nextGroupIsFirst = true;

  function flushBuffers() {
    if (removedBuf.length === 0 && addedBuf.length === 0) return;
    const maxLen = Math.max(removedBuf.length, addedBuf.length);
    for (let j = 0; j < maxLen; j++) {
      const removed = removedBuf[j];
      const added = addedBuf[j];
      const row: SideBySideRow = {
        isFirstOfChunk: j === 0 && nextGroupIsFirst,
      };
      if (removed) {
        row.leftLineNum = removed.ln;
        row.leftContent = removed.content;
        row.leftType = 'removed';
      }
      if (added) {
        row.rightLineNum = added.ln;
        row.rightContent = added.content;
        row.rightType = 'added';
      }
      rows.push(row);
    }
    removedBuf.length = 0;
    addedBuf.length = 0;
    nextGroupIsFirst = false;
  }

  for (const line of lines) {
    if (line === '') continue;

    const prefix = line[0];
    const content = line.slice(1);

    if (prefix === '-') {
      removedBuf.push({ content, ln: oldLn++ });
    } else if (prefix === '+') {
      addedBuf.push({ content, ln: newLn++ });
    } else if (prefix === ' ' || prefix === '\\') {
      if (prefix === '\\') continue; // "No newline at end of file"
      // Context line: flush change buffers first
      flushBuffers();
      rows.push({
        leftLineNum: oldLn++,
        leftContent: content,
        leftType: 'context',
        rightLineNum: newLn++,
        rightContent: content,
        rightType: 'context',
        isFirstOfChunk: false,
      });
    }
  }

  // Flush any remaining change buffers
  flushBuffers();

  return rows;
}
