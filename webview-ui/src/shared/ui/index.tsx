import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import '@vscode/codicons/dist/codicon.css';
import './tokens.css';
import './components.css';

export { useRowVirtualizer } from './uiStyle';

// 所有页面的根元素都用同一套基础样式
document.body.classList.add('kg-root');

/** 图标，name 是 codicon 的名字，例如 git-branch */
export function Icon({ name, className = '' }: { name: string; className?: string }) {
  return <span className={`codicon codicon-${name} ${className}`} aria-hidden="true" />;
}

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  primary?: boolean;
  icon?: string;
}

export function Button({ primary, icon, children, className = '', ...rest }: ButtonProps) {
  return (
    <button className={`kg-button${primary ? ' is-primary' : ''} ${className}`} {...rest}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon: string;
  /** 鼠标悬停时的说明，同时给读屏软件用 */
  title: string;
  active?: boolean;
}

export function IconButton({ icon, title, active, className = '', ...rest }: IconButtonProps) {
  return (
    <button className={`kg-icon-button${active ? ' is-active' : ''} ${className}`} title={title} aria-label={title} {...rest}>
      <Icon name={icon} />
    </button>
  );
}

export type CheckState = 'checked' | 'mixed' | 'unchecked';

/** 三态勾选框。点击时不让事件冒泡到所在的行，避免同时触发"选中这一行" */
export function Checkbox({ state, onToggle, disabled, label }: {
  state: CheckState;
  onToggle: () => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <span
      className={`kg-check is-${state}${disabled ? ' is-disabled' : ''}`}
      role="checkbox"
      aria-checked={state === 'mixed' ? 'mixed' : state === 'checked'}
      aria-label={label}
      aria-disabled={disabled}
      onClick={event => {
        event.stopPropagation();
        if (!disabled) onToggle();
      }}
      onDoubleClick={event => event.stopPropagation()}
    />
  );
}

/** 分支或 tag 的小标签。lane 是提交图里对应那条线的颜色 */
export function Chip({ icon, lane, kind, title, children }: {
  icon?: string;
  lane?: string;
  kind?: 'head' | 'tag';
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <span className={`kg-chip${kind ? ` is-${kind}` : ''}`} title={title} style={lane ? { ['--lane' as string]: lane } : undefined}>
      {icon && <Icon name={icon} />}
      <span className="kg-chip-text">{children}</span>
    </span>
  );
}

export type MenuEntry =
  | 'separator'
  | { label: string; icon?: string; shortcut?: string; danger?: boolean; disabled?: boolean; onSelect: () => void };

interface MenuState { x: number; y: number; items: MenuEntry[] }

/**
 * 右键菜单。用法：
 *   const menu = useContextMenu();
 *   <div onContextMenu={event => menu.open(event, items)} /> ... {menu.element}
 * 点按钮弹出的下拉菜单用 menu.openAt(按钮, items)。
 */
export function useContextMenu(): {
  open: (event: { clientX: number; clientY: number; preventDefault: () => void }, items: MenuEntry[]) => void;
  /** 把菜单显示在某个元素旁边：below 在它正下方，above 从它的顶边开始往上放得下就往上 */
  openAt: (anchor: Element, items: MenuEntry[], side?: 'below' | 'above') => void;
  element: React.ReactNode;
} {
  const [state, setState] = useState<MenuState | null>(null);
  const close = useCallback(() => setState(null), []);
  const open = useCallback((event: { clientX: number; clientY: number; preventDefault: () => void }, items: MenuEntry[]) => {
    event.preventDefault();
    setState({ x: event.clientX, y: event.clientY, items });
  }, []);
  const openAt = useCallback((anchor: Element, items: MenuEntry[], side: 'below' | 'above' = 'below') => {
    const rect = anchor.getBoundingClientRect();
    setState({ x: rect.left, y: side === 'below' ? rect.bottom + 4 : rect.top, items });
  }, []);
  return { open, openAt, element: state ? <Menu {...state} onClose={close} /> : null };
}

function Menu({ x, y, items, onClose }: MenuState & { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });
  const [active, setActive] = useState(-1);
  const selectable = items.map((item, index) => (item !== 'separator' && !item.disabled ? index : -1)).filter(index => index >= 0);

  // 菜单超出窗口时往回挪，保证完整可见
  useLayoutEffect(() => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition({
      left: Math.max(4, Math.min(x, window.innerWidth - rect.width - 4)),
      top: Math.max(4, Math.min(y, window.innerHeight - rect.height - 4)),
    });
  }, [x, y]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        const current = selectable.indexOf(active);
        setActive(selectable[(current + step + selectable.length) % selectable.length]);
      } else if (event.key === 'Enter' && active >= 0) {
        const item = items[active];
        onClose();
        if (item !== 'separator') item.onSelect();
      }
    };
    // 点别处、滚动、窗口失去焦点时关闭
    window.addEventListener('mousedown', onClose);
    window.addEventListener('blur', onClose);
    window.addEventListener('wheel', onClose);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onClose);
      window.removeEventListener('blur', onClose);
      window.removeEventListener('wheel', onClose);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [active, items, onClose, selectable]);

  return (
    <div
      ref={ref}
      className="kg-menu"
      role="menu"
      style={{ position: 'fixed', zIndex: 1000, ...position }}
      onMouseDown={event => event.stopPropagation()}
      onContextMenu={event => event.preventDefault()}
    >
      {items.map((item, index) => item === 'separator'
        ? <div key={index} className="kg-menu-separator" />
        : (
          <div
            key={index}
            role="menuitem"
            aria-disabled={item.disabled}
            title={item.label}
            className={`kg-menu-item${item.danger ? ' is-danger' : ''}${item.disabled ? ' is-disabled' : ''}${index === active ? ' is-active' : ''}`}
            onMouseEnter={() => setActive(item.disabled ? -1 : index)}
            onClick={() => {
              if (item.disabled) return;
              onClose();
              item.onSelect();
            }}
          >
            {item.icon && <Icon name={item.icon} />}
            <span>{item.label}</span>
            {item.shortcut && <span className="kg-shortcut">{item.shortcut}</span>}
          </div>
        ))}
    </div>
  );
}

/**
 * 拖动分隔条改变面板大小。返回当前大小和要挂在分隔条上的 onMouseDown。
 * direction 为 1 表示往下/往右拖变大，-1 表示相反。
 * min 可以是固定值，也可以是一个函数（最小值取决于面板里的内容时用）。
 */
export function useDragResize(
  initial: number,
  options: { min: number | (() => number); max: () => number; axis: 'x' | 'y'; direction?: 1 | -1 },
) {
  const [size, setSize] = useState(initial);
  const onMouseDown = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    const startPosition = options.axis === 'y' ? event.clientY : event.clientX;
    const minimum = () => (typeof options.min === 'function' ? options.min() : options.min);
    // 记下的大小可能比实际显示的小（内容把面板撑高了），从实际大小开始拖，分隔条才会立刻跟手
    const startSize = Math.max(minimum(), Math.min(options.max(), size));
    const onMove = (moveEvent: MouseEvent) => {
      const delta = (options.axis === 'y' ? moveEvent.clientY : moveEvent.clientX) - startPosition;
      setSize(Math.max(minimum(), Math.min(options.max(), startSize + delta * (options.direction ?? 1))));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [size, options]);
  return { size, onMouseDown };
}
