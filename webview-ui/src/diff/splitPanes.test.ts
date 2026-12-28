import { describe, expect, it } from 'vitest';
import { splitRatioAt } from './splitPanes';

describe('splitRatioAt', () => {
  it('分割线拖到哪里，左侧就占到哪里', () => {
    // 两侧一共 1000 像素宽，从 50 像素处开始
    expect(splitRatioAt(550, 50, 1000)).toBe(0.5);
    expect(splitRatioAt(350, 50, 1000)).toBe(0.3);
  });

  it('拖得再远，两侧也都留出一部分宽度', () => {
    expect(splitRatioAt(-500, 50, 1000)).toBe(0.1);
    expect(splitRatioAt(5000, 50, 1000)).toBe(0.9);
  });
});
