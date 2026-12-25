import { Chunk } from '@codemirror/merge';
import { describe, expect, it } from 'vitest';
import { applySelection, describeChunks, toText } from './chunks';

/** 对两段文本做 diff，返回改动块信息和"只应用部分块"的工具函数 */
function setup(original: string, modified: string) {
  const a = toText(original);
  const b = toText(modified);
  const infos = describeChunks(a, b, Chunk.build(a, b));
  const apply = (excludedIndexes: number[]) => {
    const excluded = new Set(excludedIndexes.map(index => infos[index].key));
    return applySelection(a, b, infos, key => excluded.has(key));
  };
  return { infos, apply };
}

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
});
