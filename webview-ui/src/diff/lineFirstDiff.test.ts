import { Chunk } from '@codemirror/merge';
import { describe, expect, it } from 'vitest';
import { toText } from './chunks';
import { diffConfig } from './lineFirstDiff';

const build = (original: string, modified: string) => Chunk.build(toText(original), toText(modified), diffConfig);

describe('lineFirstDiff', () => {
  it('大文件里零散加了几行：每一行单独算一处改动', () => {
    const lines = Array.from({ length: 700 }, (_, index) => `    const field${index} = form.getFieldValue('name${(index * 7) % 31}');`);
    const modified = lines.flatMap((line, index) => (index % 150 === 75 ? [`    setEdited${index}(false);`, line] : [line]));
    const chunks = build(lines.join('\n'), modified.join('\n'));
    expect(chunks).toHaveLength(5);
    // 左侧没有任何行被标成改过
    expect(chunks.every(chunk => chunk.fromA === chunk.toA)).toBe(true);
  });

  it('新增的行和上一行很像：上一行不算改动', () => {
    const chunks = build(
      'import a;\nclear();\n    setFirstEdited(false);\n    reset();\n',
      'import a;\nimport b;\nclear();\n    setFirstEdited(false);\n    setSecondEdited(false);\n    reset();\n',
    );
    expect(chunks.map(chunk => [chunk.fromA, chunk.toA, chunk.fromB, chunk.toB])).toEqual([[10, 10, 10, 20], [46, 46, 56, 84]]);
  });

  it('只改了行里的一个词：只标出这个词', () => {
    const [chunk] = build('const label = LABELS[value];\n', 'const label = NAMES[value];\n');
    expect(chunk.changes).toMatchObject([{ fromA: 14, toA: 19, fromB: 14, toB: 18 }]);
  });

  it('不同的行太多时退回按字符比较，不报错', () => {
    const lines = Array.from({ length: 70000 }, (_, index) => `line ${index}`);
    expect(build(lines.join('\n'), [...lines, 'last'].join('\n'))).toHaveLength(1);
  });
});
