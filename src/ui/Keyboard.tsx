import { type CSSProperties, type PointerEvent, useRef, useState } from 'react';
import type { KeyShape, Layout, LooseBinding } from '../core';
import { type KeyLabel, keyLabel, type LabelContext } from '../editor/labels';

/** The rectangle around all keys, taking rotation into account. */
export function boundsOf(keys: readonly KeyShape[]) {
  const corners = keys.flatMap(({ x, y, w, h, r, rx, ry }) => {
    const angle = (r * Math.PI) / 180;
    return [
      [x, y],
      [x + w, y],
      [x, y + h],
      [x + w, y + h],
    ].map(([px, py]) => {
      const dx = px! - rx;
      const dy = py! - ry;
      return [rx + dx * Math.cos(angle) - dy * Math.sin(angle), ry + dx * Math.sin(angle) + dy * Math.cos(angle)] as const;
    });
  });
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
}

/** Where a key goes inside a box that shows `bounds`. */
export function keyStyle(
  { x, y, w, h, r, rx, ry }: KeyShape,
  { left, top, width, height }: ReturnType<typeof boundsOf>,
): CSSProperties {
  return {
    left: `${((x - left) / width) * 100}%`,
    top: `${((y - top) / height) * 100}%`,
    width: `${(w / width) * 100}%`,
    height: `${(h / height) * 100}%`,
    ...(r !== 0 && {
      transform: `rotate(${r}deg)`,
      transformOrigin: `${((rx - x) / w) * 100}% ${((ry - y) / h) * 100}%`,
    }),
  };
}

export function KeyFace({ label }: { readonly label: KeyLabel }) {
  const { main, secondary, behavior } = label;
  const size = main.text.length <= 2 ? 'large' : main.text.length <= 6 ? 'medium' : 'small';
  return (
    <>
      <span className="behavior">{behavior}</span>
      <span className={`main ${size}`}>
        {main.color && <span className="swatch" style={{ background: main.color }} />}
        {main.text}
      </span>
      {secondary && (
        <span className="secondary">
          {secondary.color && <span className="swatch" style={{ background: secondary.color }} />}
          {secondary.text}
        </span>
      )}
    </>
  );
}

export function Keyboard({
  layout,
  bindings,
  context,
  editable,
  selected,
  onSelect,
  onSelectArea,
}: {
  readonly layout: Layout;
  readonly bindings: readonly LooseBinding[];
  readonly context: LabelContext;
  readonly editable: boolean;
  /** Makes the keys toggles, including those without a binding. */
  readonly selected?: ReadonlySet<number>;
  readonly onSelect: (binding: number) => void;
  /** Allows dragging the mouse over several keys. */
  readonly onSelectArea?: (keys: readonly number[]) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const [area, setArea] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const boxTo = ({ clientX, clientY }: PointerEvent) => {
    const { x, y } = start.current!;
    return { left: Math.min(x, clientX), top: Math.min(y, clientY), width: Math.abs(clientX - x), height: Math.abs(clientY - y) };
  };
  const drag = onSelectArea && {
    onPointerDown: (event: PointerEvent) => {
      dragged.current = false;
      // Touching and moving has to keep scrolling the page.
      if (event.pointerType === 'mouse' && event.button === 0) start.current = { x: event.clientX, y: event.clientY };
    },
    onPointerMove: (event: PointerEvent) => {
      // The button may have been released outside the window.
      if (event.buttons === 0) start.current = null;
      if (!start.current) return;
      const box = boxTo(event);
      if (!dragged.current && Math.max(box.width, box.height) < 6) return;
      if (!dragged.current) container.current!.setPointerCapture(event.pointerId);
      dragged.current = true;
      const { left, top } = container.current!.getBoundingClientRect();
      setArea({ ...box, left: box.left - left, top: box.top - top });
    },
    onPointerUp: (event: PointerEvent) => {
      if (dragged.current && start.current) {
        const box = boxTo(event);
        onSelectArea(
          [...container.current!.querySelectorAll('.key')].flatMap((key, i) => {
            const { left, top, right, bottom } = key.getBoundingClientRect();
            const hit = left < box.left + box.width && right > box.left && top < box.top + box.height && bottom > box.top;
            return hit ? [i] : [];
          }),
        );
      }
      start.current = null;
      setArea(null);
    },
    onPointerCancel: () => {
      start.current = null;
      setArea(null);
    },
    // The end of a drag may also count as a click on a key.
    onClickCapture: (event: { stopPropagation: () => void }) => {
      if (dragged.current) event.stopPropagation();
      dragged.current = false;
    },
  };
  // Bindings without a key must stay reachable, so put them below the keyboard.
  const base = boundsOf(layout.keys);
  const extra = Math.max(0, bindings.length - layout.keys.length);
  const columns = Math.max(1, Math.floor(base.width));
  const keys = [
    ...layout.keys,
    ...Array.from({ length: extra }, (_, i): KeyShape => {
      const x = base.left + (i % columns);
      const y = base.top + base.height + 0.5 + Math.floor(i / columns);
      return { x, y, w: 1, h: 1, r: 0, rx: x, ry: y };
    }),
  ];
  const bounds = boundsOf(keys);
  const { width, height } = bounds;
  const style = { '--columns': width, aspectRatio: `${width} / ${height}` } as CSSProperties;
  return (
    <div ref={container} className="keyboard" style={style} {...drag}>
      {area && <span className="area" style={area} />}
      {keys.map((key, i) => {
        const binding = bindings[i];
        const label = binding && keyLabel(binding, context);
        return (
          <button
            // A key's position is its identity.
            // eslint-disable-next-line react/no-array-index-key
            key={i}
            type="button"
            className={`key${label?.problem ? ' problem' : ''}${binding?.behavior === 'trans' || binding?.behavior === 'none' ? ' faint' : ''}`}
            disabled={!editable || (!binding && !selected)}
            aria-pressed={selected?.has(i)}
            title={binding ? [binding.text, label?.problem].filter(Boolean).join('\n') : 'No binding'}
            aria-label={`Key ${i}: ${binding?.text ?? 'no binding'}`}
            style={keyStyle(key, bounds)}
            onClick={() => onSelect(i)}
          >
            <span className="cap">{label && <KeyFace label={label} />}</span>
          </button>
        );
      })}
    </div>
  );
}
