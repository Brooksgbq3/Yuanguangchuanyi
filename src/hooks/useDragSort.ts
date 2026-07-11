import { useRef, useCallback, useState } from 'react';
import { useDebounce } from './useDebounce';

interface DragItem {
  id: string;
  [key: string]: any;
}

interface UseDragSortOptions {
  /** 长按激活拖拽的毫秒数，默认 300 */
  longPressDelay?: number;
}

export function useDragSort(
  items: DragItem[],
  onReorder: (newItems: DragItem[]) => void,
  options: UseDragSortOptions = {}
) {
  const { longPressDelay = 300 } = options;

  const [dragState, setDragState] = useState<{
    active: boolean;
    dragIndex: number | null;
    overIndex: number | null;
  }>({ active: false, dragIndex: null, overIndex: null });

  const pressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    dragIndex: number | null;
  }>({ startX: 0, startY: 0, dragIndex: null });
  const isDraggingRef = useRef(false);

  const debouncedDragState = useDebounce(dragState, 50);

  const onMouseDown = useCallback(
    (index: number, e: React.MouseEvent | React.TouchEvent) => {
      if (pressTimerRef.current) clearTimeout(pressTimerRef.current);

      const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
      const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;

      dragRef.current = { startX: clientX, startY: clientY, dragIndex: index };

      pressTimerRef.current = setTimeout(() => {
        isDraggingRef.current = true;
        setDragState({ active: true, dragIndex: index, overIndex: null });
      }, longPressDelay);
    },
    [longPressDelay]
  );

  const onMouseMove = useCallback(
    (e: React.MouseEvent | React.TouchEvent) => {
      if (!isDraggingRef.current || dragState.dragIndex === null) return;

      const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
      const cardElements = document.querySelectorAll('[data-drag-index]');
      let overIndex: number | null = null;

      cardElements.forEach((el) => {
        const rect = el.getBoundingClientRect();
        const idx = parseInt(el.getAttribute('data-drag-index') || '-1', 10);
        if (idx === -1) return;
        if (clientY >= rect.top && clientY <= rect.bottom) {
          const midY = rect.top + rect.height / 2;
          // If above midpoint, insert before; otherwise after
          if (clientY < midY) {
            overIndex = idx;
          } else {
            overIndex = idx + 1;
          }
        }
      });

      setDragState((prev) => ({ ...prev, overIndex }));
    },
    [dragState.dragIndex]
  );

  const onMouseUp = useCallback(() => {
    if (pressTimerRef.current) clearTimeout(pressTimerRef.current);

    if (isDraggingRef.current && dragState.dragIndex !== null && dragState.overIndex !== null) {
      const newItems = [...items];
      const [moved] = newItems.splice(dragState.dragIndex, 1);
      const targetIndex =
        dragState.overIndex > dragState.dragIndex
          ? dragState.overIndex - 1
          : dragState.overIndex;
      newItems.splice(targetIndex, 0, moved);
      onReorder(newItems);
    }

    isDraggingRef.current = false;
    setDragState({ active: false, dragIndex: null, overIndex: null });
    dragRef.current = { startX: 0, startY: 0, dragIndex: null };
  }, [items, dragState, onReorder]);

  const getDragProps = useCallback(
    (index: number) => ({
      'data-drag-index': index,
      onMouseDown: (e: React.MouseEvent) => onMouseDown(index, e),
      onTouchStart: (e: React.TouchEvent) => onMouseDown(index, e),
      onMouseMove,
      onTouchMove: onMouseMove,
      onMouseUp,
      onTouchEnd: onMouseUp,
      onMouseLeave: onMouseUp,
      style: {
        cursor: isDraggingRef.current ? 'grabbing' : 'grab',
        opacity: debouncedDragState.dragIndex === index ? 0.5 : 1,
        transition: 'opacity 0.15s ease',
        userSelect: 'none' as const,
        WebkitUserSelect: 'none' as const,
      } as React.CSSProperties,
    }),
    [debouncedDragState, onMouseDown, onMouseMove, onMouseUp]
  );

  const isDragging = debouncedDragState.active;
  const dragOverIndex = debouncedDragState.overIndex;

  return {
    getDragProps,
    isDragging,
    dragOverIndex,
  };
}
