import { Chunk } from '@codemirror/merge';
import { ChangeSet } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { adjacentChunkStart, applySelection, describeChunks, toText } from './chunks';
import { diffConfig } from './lineFirstDiff';

/** 对两段文本做 diff，返回改动块信息和"只应用部分块"的工具函数 */
function setup(original: string, modified: string) {
  const a = toText(original);
  const b = toText(modified);
  const infos = describeChunks(a, b, Chunk.build(a, b, diffConfig));
  const apply = (excludedIndexes: number[]) => {
    const excluded = new Set(excludedIndexes.map(index => infos[index].key));
    return applySelection(a, b, infos, key => excluded.has(key));
  };
  return { infos, apply };
}

describe('adjacentChunkStart', () => {
  /** 从 cursor 开始朝一个方向一直跳，返回依次停下的位置 */
  function walk(original: string, modified: string, cursor: number, direction: 'prev' | 'next'): number[] {
    const a = toText(original);
    const b = toText(modified);
    const chunks = Chunk.build(a, b, diffConfig);
    const stops: number[] = [];
    for (let next = adjacentChunkStart(chunks, cursor, b.length, direction); next !== undefined;
      next = adjacentChunkStart(chunks, next, b.length, direction)) stops.push(next);
    return stops;
  }

  it('依次经过每处改动，到头后返回 undefined，不绕回', () => {
    const original = 'a\nb\nc\nd\ne\nf\ng\n';
    const modified = 'a\nB\nc\nd\ne\nF\ng\n';
    expect(walk(original, modified, 0, 'next')).toEqual([2, 10]);
    expect(walk(original, modified, 10, 'prev')).toEqual([2]);
  });

  it('只有一处改动，或改动从文件开头开始：光标已经在上面，直接算到头', () => {
    expect(walk('a\nb\n', 'A\nb\n', 0, 'next')).toEqual([]);
    expect(walk('', 'new\nfile\n', 0, 'next')).toEqual([]);
  });

  it('纯删除的改动（含文件末尾没有换行符的）也只停一次', () => {
    expect(walk('a\nb\nc\nd\ne\nf', 'a\nc\nd\ne', 0, 'next')).toHaveLength(2);
    expect(walk('a\nb', '', 0, 'next')).toEqual([]);
  });
});

describe('applySelection', () => {
  const original = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n';
  const modified = 'one\nTWO\nthree\nfour\nfive\nsix\nSEVEN\neight\nnine\n';

  it('全部勾选得到修改后的内容，全部不勾选得到原内容', () => {
    const { infos, apply } = setup(original, modified);
    expect(infos).toHaveLength(3);
    expect(apply([])).toBe(modified);
    expect(apply([0, 1, 2])).toBe(original);
  });

  it('只勾选一部分：勾选的块用新内容，其余保持原样', () => {
    const { apply } = setup(original, modified);
    expect(apply([1, 2])).toBe('one\nTWO\nthree\nfour\nfive\nsix\nseven\neight\n');
    expect(apply([0])).toBe('one\ntwo\nthree\nfour\nfive\nsix\nSEVEN\neight\nnine\n');
  });

  it('纯新增和纯删除的块', () => {
    const { infos, apply } = setup('a\nb\nc\nd\ne\nf\ng\n', 'a\nNEW\nb\nc\nd\ne\ng\n');
    expect(infos).toHaveLength(2);
    expect(apply([0])).toBe('a\nb\nc\nd\ne\ng\n');
    expect(apply([1])).toBe('a\nNEW\nb\nc\nd\ne\nf\ng\n');
  });

  it('文件末尾没有换行符时结果也不多不少', () => {
    const { apply } = setup('x\ny', 'x\ny\nz');
    expect(apply([])).toBe('x\ny\nz');
    expect(apply([0])).toBe('x\ny');

    const removed = setup('x\ny\nz', 'x\ny');
    expect(removed.apply([])).toBe('x\ny');
    expect(removed.apply([0])).toBe('x\ny\nz');
  });

  it('新文件（原内容为空）', () => {
    const { infos, apply } = setup('', 'first\nsecond\n');
    expect(infos).toHaveLength(1);
    expect(apply([])).toBe('first\nsecond\n');
    expect(apply([0])).toBe('');
  });

  it('大文件里只勾选其中一处：只有这一处用新内容', () => {
    const lines = Array.from({ length: 700 }, (_, index) => `    const field${index} = form.getFieldValue('name${(index * 7) % 31}');`);
    const withInserted = (positions: number[]) => lines
      .flatMap((line, index) => (positions.includes(index) ? [`    setEdited${index}(false);`, line] : [line])).join('\n');
    const { infos, apply } = setup(lines.join('\n'), withInserted([75, 225, 375, 525, 675]));
    expect(infos).toHaveLength(5);
    expect(apply([0, 2, 3, 4])).toBe(withInserted([225]));
  });

  it('在空行旁边再加空行：每一处都能单独勾选', () => {
    for (const [original, modified] of [
      ['\n}\n}\n', '\n\n}\n\n}\n'],
      ['first\n\nsecond\nthird\n', 'first\n\n\n\nsecond\nTHIRD\n'],
      ['\nab', '\n\nab'],
      ['first\n\n\n\nsecond\nthird\n', 'first\n\nsecond\nTHIRD\n'],
    ]) {
      const { infos, apply } = setup(original, modified);
      expect(apply(infos.map((_, index) => index))).toBe(original);
      expect(apply([])).toBe(modified);
    }
  });

  it('随机改动：全部勾选等于修改后的内容，全部不勾选等于原内容', () => {
    let seed = 1;
    // 固定种子的随机数，保证每次测试的内容一样
    const random = (limit: number) => {
      seed = (seed * 48271) % 2147483647;
      return Math.floor((seed / 2147483647) * limit);
    };
    const samples = ['', '', '}', '  return 1;', 'if (ready) {', '中文😀'];
    const randomLines = (count: number) => Array.from({ length: count }, () => samples[random(samples.length)]);
    for (let round = 0; round < 3000; round++) {
      const originalLines = randomLines(1 + random(30));
      const modifiedLines = [...originalLines];
      for (let edit = random(4); edit >= 0; edit--) {
        modifiedLines.splice(random(modifiedLines.length + 1), random(3), ...randomLines(random(3)));
      }
      const original = originalLines.join('\n');
      const modified = modifiedLines.join('\n');
      const { infos, apply } = setup(original, modified);
      expect(apply(infos.map((_, index) => index))).toBe(original);
      expect(apply([])).toBe(modified);
    }
  });
});

describe('describeChunks', () => {
  it('内容完全相同的两个块有不同的标识', () => {
    const { infos } = setup('a\nx\nb\nc\nd\ne\nf\nx\ng\n', 'a\nY\nb\nc\nd\ne\nf\nY\ng\n');
    expect(infos).toHaveLength(2);
    expect(infos[0].key).not.toBe(infos[1].key);
  });

  it('文件别处改了，没动的块标识不变', () => {
    const before = setup('a\nx\nb\nc\nd\ne\nf\ng\n', 'a\nY\nb\nc\nd\ne\nf\ng\n');
    const after = setup('a\nx\nb\nc\nd\ne\nf\ng\n', 'a\nY\nb\nc\nd\ne\nf\ng\nextra\n');
    expect(after.infos[0].key).toBe(before.infos[0].key);
  });

  it('编辑之后更新出来的改动块，和重新计算的一样', () => {
    // 文件要足够长：CodeMirror 只重算编辑位置前后各 1000 个字符
    const lines = Array.from({ length: 300 }, (_, index) => `const value${index} = ${index};`);
    const original = toText(lines.join('\n'));
    const before = toText(lines.map((line, index) => (index % 50 === 10 ? `${line} // changed` : line)).join('\n'));
    const edit = ChangeSet.of({ from: before.line(150).from, insert: 'added();\n\n' }, before.length);
    const after = edit.apply(before);
    const updated = Chunk.updateB(Chunk.build(original, before, diffConfig), original, after, edit, diffConfig);
    const ranges = (chunks: readonly Chunk[]) => chunks.map(chunk => [chunk.fromA, chunk.toA, chunk.fromB, chunk.toB]);
    expect(ranges(updated)).toEqual(ranges(Chunk.build(original, after, diffConfig)));
  });
});
