import { defaultKeymap, history, historyKeymap, indentWithTab, invertedEffects } from '@codemirror/commands';
import { Compartment, EditorState, Extension, RangeSetBuilder, StateEffect, StateField, Text } from '@codemirror/state';
import { Decoration, drawSelection, EditorView, gutter, GutterMarker, highlightSpecialChars, keymap, lineNumbers } from '@codemirror/view';
import { baseTheme } from '../diff/editor';
import { loadLanguage, syntaxColors } from '../diff/languages';
import { diff3, initialResult, joinLines, Region, splitLines } from './merge3';

/** 冲突的两边：ours 显示在左栏，theirs 显示在右栏 */
export type Side = 'ours' | 'theirs';

/** 冲突里某一边的处理情况：pending 还没决定，applied 已采用，ignored 已忽略 */
type SideState = 'pending' | 'applied' | 'ignored';

/** 一处改动在中间结果栏里的位置和处理情况 */
interface RegionState {
  /** 在结果文本里占的字符范围，to 不包含 */
  from: number;
  to: number;
  ours: SideState;
  theirs: SideState;
}

export interface MergeStatus {
  /** 还没处理完的冲突数 */
  unresolved: number;
  /** 冲突总数 */
  conflicts: number;
  /** 没有冲突、已经自动合并进结果的改动数 */
  merged: number;
}

export interface MergeEditorOptions {
  parents: Record<Side | 'result', HTMLElement>;
  path: string;
  base: string;
  ours: string;
  theirs: string;
  labels: { accept: string; ignore: string };
  onStatus: (status: MergeStatus) => void;
}

export interface MergeEditor {
  destroy: () => void;
  /** 跳到下一个 / 上一个还没处理完的冲突 */
  next: () => void;
  previous: () => void;
  /** 还没处理的冲突全部采用某一边 */
  acceptAll: (side: Side) => void;
  /** 中间结果栏当前的内容 */
  result: () => string;
}

/** 修改某一处改动的状态。位置是这次修改之后文本里的位置 */
const setRegion = StateEffect.define<{ index: number; state: RegionState }>({
  map: (value, mapping) => ({
    index: value.index,
    state: { ...value.state, from: mapping.mapPos(value.state.from, -1), to: mapping.mapPos(value.state.to, -1) },
  }),
});

/** 中间栏里所有改动的位置和状态；用户编辑时位置跟着移动 */
const regionsField = StateField.define<RegionState[]>({
  create: () => [],
  update(states, transaction) {
    let next = states;
    if (transaction.docChanged) {
      next = states.map(state => {
        const from = transaction.changes.mapPos(state.from, -1);
        return { ...state, from, to: Math.max(from, transaction.changes.mapPos(state.to, -1)) };
      });
    }
    for (const effect of transaction.effects) {
      if (effect.is(setRegion)) {
        if (next === states) next = states.slice();
        next[effect.value.index] = effect.value.state;
      }
    }
    return next;
  },
});

/** 撤销时把改动的状态也恢复成之前的样子 */
const undoRegionStates = invertedEffects.of(transaction => {
  const before = transaction.startState.field(regionsField);
  return transaction.effects
    .filter(effect => effect.is(setRegion))
    .map(effect => setRegion.of({ index: effect.value.index, state: before[effect.value.index] }));
});

/** 把中间栏的最新状态同步给左右两栏，它们据此决定底色和按钮 */
const syncStates = StateEffect.define<RegionState[]>();
const sideStatesField = StateField.define<RegionState[]>({
  create: () => [],
  update(states, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(syncStates)) return effect.value;
    }
    return states;
  },
});

/**
 * 冲突算不算处理完了：采用了任意一边，或者两边都忽略了。
 * 采用一边之后另一边的按钮还在，可以再点"采用"把它接在后面。
 */
function isResolved(state: RegionState): boolean {
  return state.ours === 'applied' || state.theirs === 'applied' || (state.ours === 'ignored' && state.theirs === 'ignored');
}

/** 一处改动所在行的样式：冲突未处理、冲突已处理、没有冲突的改动 */
function lineClass(region: Region, state: RegionState): string {
  if (region.kind !== 'conflict') return 'kg-merge-line is-change';
  return isResolved(state) ? 'kg-merge-line is-resolved' : 'kg-merge-line is-conflict';
}

/** 左右两栏里"采用"和"忽略"两个小按钮 */
class ActionMarker extends GutterMarker {
  constructor(private readonly index: number, private readonly side: Side, private readonly labels: { accept: string; ignore: string }) {
    super();
  }

  eq(other: ActionMarker): boolean {
    return other.index === this.index;
  }

  toDOM(): HTMLElement {
    const wrapper = document.createElement('span');
    wrapper.className = 'kg-merge-actions';
    const button = (action: 'accept' | 'ignore', icon: string, title: string) => {
      const element = document.createElement('span');
      element.className = `kg-merge-action codicon codicon-${icon}`;
      element.title = title;
      element.setAttribute('role', 'button');
      element.dataset.action = action;
      element.dataset.index = String(this.index);
      return element;
    };
    const accept = button('accept', this.side === 'ours' ? 'chevron-right' : 'chevron-left', this.labels.accept);
    const ignore = button('ignore', 'close', this.labels.ignore);
    // "采用"按钮靠近中间栏
    wrapper.append(...(this.side === 'ours' ? [ignore, accept] : [accept, ignore]));
    return wrapper;
  }
}

/** 给一段行范围（行号从 0 开始，end 不包含）加上整行底色；范围为空时在那个位置画一条细线 */
function addLineDecorations(builder: RangeSetBuilder<Decoration>, doc: Text, start: number, end: number, className: string): void {
  if (start === end) {
    const line = doc.line(Math.min(start + 1, doc.lines));
    builder.add(line.from, line.from, Decoration.line({ class: `${className} is-empty` }));
    return;
  }
  for (let number = start + 1; number <= Math.min(end, doc.lines); number++) {
    const line = doc.line(number);
    builder.add(line.from, line.from, Decoration.line({ class: className }));
  }
}

/** 中间栏里一处改动占哪些行（行号从 0 开始，end 不包含） */
function resultLines(doc: Text, state: RegionState): [number, number] {
  const start = doc.lineAt(state.from).number - 1;
  return [start, state.to > state.from ? doc.lineAt(state.to - 1).number : start];
}

/**
 * 把一栏里的行位置换算到另一栏：没改动的部分行数相同，直接平移；
 * 落在某处改动里面时，按它在两栏里的行数比例换算。
 */
function mapLine(position: number, source: Array<[number, number]>, target: Array<[number, number]>): number {
  let sourceEnd = 0;
  let targetEnd = 0;
  for (let index = 0; index < source.length; index++) {
    const [sourceFrom, sourceTo] = source[index];
    const [targetFrom, targetTo] = target[index];
    if (position < sourceFrom) break;
    if (position < sourceTo) return targetFrom + (position - sourceFrom) * (targetTo - targetFrom) / (sourceTo - sourceFrom);
    sourceEnd = sourceTo;
    targetEnd = targetTo;
  }
  return targetEnd + (position - sourceEnd);
}

/** 建三栏合并编辑器：左栏我方，中间是可编辑的结果，右栏对方 */
export function createMergeEditor(options: MergeEditorOptions): MergeEditor {
  const regions = diff3(options.base, options.ours, options.theirs);
  const initial = initialResult(options.base, options.ours, options.theirs, regions);
  const sideLines: Record<Side, string[]> = { ours: splitLines(options.ours), theirs: splitLines(options.theirs) };
  const initialStates: RegionState[] = regions.map((region, index) => ({
    ...initial.ranges[index],
    // 只有冲突需要用户决定；没有冲突的改动一开始就已经合并进结果了
    ours: region.kind === 'conflict' ? 'pending' : 'applied',
    theirs: region.kind === 'conflict' ? 'pending' : 'applied',
  }));
  const sideRange = (region: Region, side: Side): [number, number] =>
    side === 'ours' ? [region.oursStart, region.oursEnd] : [region.theirsStart, region.theirsEnd];

  const language = new Compartment();
  const shared: Extension = [lineNumbers(), highlightSpecialChars(), drawSelection(), baseTheme, syntaxColors(), language.of([])];

  let center: EditorView;

  /** 采用某一边的内容。另一边已经采用过的话，接在它后面（两边都要） */
  const applySide = (index: number, side: Side, ignoreOther = false) => {
    const state = center.state.field(regionsField)[index];
    if (state[side] !== 'pending') return;
    const other: Side = side === 'ours' ? 'theirs' : 'ours';
    const doc = center.state.doc;
    const [start, end] = sideRange(regions[index], side);
    const from = state[other] === 'applied' ? state.to : state.from;
    let insert = joinLines(sideLines[side].slice(start, end));
    // 正常情况下每一行都自带换行符；只有文件末尾没有换行时才需要在这里补，免得两行连在一起
    if (insert && from > 0 && doc.sliceString(from - 1, from) !== '\n') insert = `\n${insert}`;
    if (insert && !insert.endsWith('\n') && state.to < doc.length) insert += '\n';
    const next: RegionState = { ...state, to: from + insert.length, [side]: 'applied' };
    if (ignoreOther && next[other] === 'pending') next[other] = 'ignored';
    center.dispatch({
      changes: { from, to: state.to, insert },
      effects: setRegion.of({ index, state: next }),
    });
  };

  const ignoreSide = (index: number, side: Side) => {
    const state = center.state.field(regionsField)[index];
    if (state[side] !== 'pending') return;
    center.dispatch({ effects: setRegion.of({ index, state: { ...state, [side]: 'ignored' } }) });
  };

  /** 建左栏或右栏：只读，显示这一边的内容，冲突旁边有"采用 / 忽略"按钮 */
  const createSideView = (side: Side): EditorView => {
    const doc = Text.of((side === 'ours' ? options.ours : options.theirs).split('\n'));
    // 每处改动的按钮放在它的第一行；这一边是空的（删除）时放在删除位置那一行
    const markerLines = new Map<number, number>();
    regions.forEach((region, index) => {
      if (region.kind === 'conflict') markerLines.set(doc.line(Math.min(sideRange(region, side)[0] + 1, doc.lines)).from, index);
    });
    const decorations = EditorView.decorations.compute([sideStatesField], state => {
      const states = state.field(sideStatesField);
      const builder = new RangeSetBuilder<Decoration>();
      regions.forEach((region, index) => {
        if (states[index]) addLineDecorations(builder, state.doc, ...sideRange(region, side), lineClass(region, states[index]));
      });
      return builder.finish();
    });
    const actions = gutter({
      class: 'kg-merge-gutter',
      side: side === 'ours' ? 'after' : 'before',
      lineMarker(view, line) {
        const index = markerLines.get(line.from);
        if (index === undefined) return null;
        return view.state.field(sideStatesField)[index]?.[side] === 'pending' ? new ActionMarker(index, side, options.labels) : null;
      },
      lineMarkerChange: update => update.startState.field(sideStatesField) !== update.state.field(sideStatesField),
      initialSpacer: () => new ActionMarker(-1, side, options.labels),
      domEventHandlers: {
        mousedown(_view, _line, event) {
          const target = event.target as HTMLElement;
          const index = Number(target.dataset.index);
          if (target.dataset.action === 'accept') applySide(index, side);
          else if (target.dataset.action === 'ignore') ignoreSide(index, side);
          else return false;
          return true;
        },
      },
    });
    return new EditorView({
      parent: options.parents[side],
      state: EditorState.create({
        doc,
        extensions: [
          shared, EditorState.readOnly.of(true), EditorView.editable.of(false),
          sideStatesField.init(() => initialStates), decorations, actions,
        ],
      }),
    });
  };

  const reportStatus = (states: RegionState[]) => {
    const conflicts = regions.filter(region => region.kind === 'conflict').length;
    const unresolved = regions.filter((region, index) => region.kind === 'conflict' && !isResolved(states[index])).length;
    options.onStatus({ unresolved, conflicts, merged: regions.length - conflicts });
  };

  const sides: Record<Side, EditorView> = { ours: createSideView('ours'), theirs: createSideView('theirs') };

  const centerDecorations = EditorView.decorations.compute(['doc', regionsField], state => {
    const builder = new RangeSetBuilder<Decoration>();
    state.field(regionsField).forEach((regionState, index) => {
      addLineDecorations(builder, state.doc, ...resultLines(state.doc, regionState), lineClass(regions[index], regionState));
    });
    return builder.finish();
  });

  center = new EditorView({
    parent: options.parents.result,
    state: EditorState.create({
      doc: Text.of(initial.content.split('\n')),
      extensions: [
        shared, history(), keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        regionsField.init(() => initialStates), undoRegionStates, centerDecorations,
        EditorView.updateListener.of(update => {
          const states = update.state.field(regionsField);
          if (states === update.startState.field(regionsField)) return;
          for (const view of Object.values(sides)) view.dispatch({ effects: syncStates.of(states) });
          reportStatus(states);
        }),
      ],
    }),
  });

  // ── 三栏一起滚动 ──
  const panes: Array<{ view: EditorView; ranges: () => Array<[number, number]> }> = [
    { view: sides.ours, ranges: () => regions.map(region => sideRange(region, 'ours')) },
    { view: center, ranges: () => center.state.field(regionsField).map(state => resultLines(center.state.doc, state)) },
    { view: sides.theirs, ranges: () => regions.map(region => sideRange(region, 'theirs')) },
  ];
  // 只跟着用户正在操作的那一栏滚动，免得三栏互相带着来回滚
  let driver = center;
  const disposers: Array<() => void> = [];
  const listen = (element: HTMLElement, type: string, handler: () => void, capture = false) => {
    element.addEventListener(type, handler, { capture, passive: true });
    disposers.push(() => element.removeEventListener(type, handler, { capture }));
  };
  for (const pane of panes) {
    for (const type of ['wheel', 'mousedown', 'keydown', 'touchstart']) {
      listen(pane.view.dom, type, () => { driver = pane.view; }, true);
    }
    listen(pane.view.scrollDOM, 'scroll', () => {
      if (pane.view !== driver) return;
      const scroller = pane.view.scrollDOM;
      const block = pane.view.lineBlockAtHeight(scroller.scrollTop);
      const line = pane.view.state.doc.lineAt(block.from).number - 1;
      const position = line + (block.height > 0 ? Math.max(0, Math.min(1, (scroller.scrollTop - block.top) / block.height)) : 0);
      const sourceRanges = pane.ranges();
      for (const other of panes) {
        if (other === pane) continue;
        const doc = other.view.state.doc;
        const mapped = Math.max(0, mapLine(position, sourceRanges, other.ranges()));
        const targetLine = Math.min(Math.floor(mapped), doc.lines - 1);
        const targetBlock = other.view.lineBlockAt(doc.line(targetLine + 1).from);
        other.view.scrollDOM.scrollTop = targetBlock.top + (mapped - targetLine) * targetBlock.height;
        other.view.scrollDOM.scrollLeft = scroller.scrollLeft;
      }
    });
  }

  /** 跳到某个方向上最近的、还没处理完的冲突；到头了就绕回去 */
  const jump = (direction: 1 | -1) => {
    const states = center.state.field(regionsField);
    const pending = states.filter((state, index) => regions[index].kind === 'conflict' && !isResolved(state));
    if (pending.length === 0) return;
    const head = center.state.selection.main.head;
    const target = direction === 1
      ? pending.find(state => state.from > head) ?? pending[0]
      : [...pending].reverse().find(state => state.from < head) ?? pending[pending.length - 1];
    driver = center;
    center.dispatch({ selection: { anchor: target.from }, effects: EditorView.scrollIntoView(target.from, { y: 'center' }) });
    center.focus();
  };

  void loadLanguage(options.path).then(extension => {
    for (const pane of panes) pane.view.dispatch({ effects: language.reconfigure(extension) });
  });
  reportStatus(initialStates);

  return {
    destroy: () => {
      for (const dispose of disposers) dispose();
      for (const pane of panes) pane.view.destroy();
    },
    next: () => jump(1),
    previous: () => jump(-1),
    acceptAll: side => {
      // 从后往前处理，前面的位置不受影响
      for (let index = regions.length - 1; index >= 0; index--) {
        const state = center.state.field(regionsField)[index];
        if (state[side] === 'pending') applySide(index, side, true);
        else ignoreSide(index, side === 'ours' ? 'theirs' : 'ours');
      }
    },
    result: () => center.state.doc.toString(),
  };
}
