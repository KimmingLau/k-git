import { describe, expect, it } from 'vitest';
import { RefLabel } from '../shared/types';
import { sortRefs } from './refs';

const ref = (kind: RefLabel['kind'], name: string, current = false): RefLabel => ({ kind, name, current });

describe('sortRefs', () => {
  it('当前分支排最前，然后是本地分支、远程分支、tag', () => {
    const refs = [ref('tag', 'v1'), ref('remote', 'origin/main'), ref('branch', 'other'), ref('branch', 'main', true)];
    expect(sortRefs(refs).map(item => item.name)).toEqual(['main', 'other', 'origin/main', 'v1']);
  });

  it('没有指向分支的 HEAD 排最前', () => {
    expect(sortRefs([ref('branch', 'main'), ref('head', 'HEAD', true)]).map(item => item.name)).toEqual(['HEAD', 'main']);
  });

  it('同一类保持原来的顺序，不改动传入的数组', () => {
    const refs = [ref('tag', 'v2'), ref('tag', 'v1'), ref('branch', 'main')];
    expect(sortRefs(refs).map(item => item.name)).toEqual(['main', 'v2', 'v1']);
    expect(refs[0].name).toBe('v2');
  });
});
