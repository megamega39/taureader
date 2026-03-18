import { useCallback, useRef } from 'react';

const DRAG_THRESHOLD = 5; // px - minimum movement to start pan (avoids conflict with click/dblclick)

export function useImagePan(zoomLevel: number, enabled: boolean) {
  const containerRef = useRef<HTMLDivElement>(null);

  const onMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (e.button !== 0 || !enabled || zoomLevel <= 1) return;
      const el = containerRef.current;
      if (!el) return;

      const startX = e.clientX;
      const startY = e.clientY;
      const startScrollLeft = el.scrollLeft;
      const startScrollTop = el.scrollTop;
      let hasMoved = false;

      const onMove = (e2: MouseEvent) => {
        const dx = e2.clientX - startX;
        const dy = e2.clientY - startY;
        if (!hasMoved && Math.sqrt(dx * dx + dy * dy) < DRAG_THRESHOLD) return;
        if (!hasMoved) {
          hasMoved = true;
          document.body.style.cursor = 'grabbing';
          document.body.style.userSelect = 'none';
        }
        el.scrollLeft = startScrollLeft - dx;
        el.scrollTop = startScrollTop - dy;
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      e.preventDefault();
    },
    [enabled, zoomLevel]
  );

  return { containerRef, panHandlers: { onMouseDown } };
}
