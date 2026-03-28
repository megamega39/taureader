import { useRef, useEffect, useCallback } from 'react';

/**
 * ホバープレビュー用の遅延タイマーフック。
 * マウスエンターで指定ms後にコールバック、リーブでキャンセル。
 */
export function useHoverTimer(
  onHover: (path: string | null, pos?: { x: number; y: number }) => void,
  delay = 100
) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleMouseEnter = useCallback((path: string, ev: React.MouseEvent) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    const { clientX, clientY } = ev;
    timerRef.current = setTimeout(() => {
      onHover(path, { x: clientX, y: clientY });
    }, delay);
  }, [onHover, delay]);

  const handleMouseLeave = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    onHover(null);
  }, [onHover]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return { handleMouseEnter, handleMouseLeave };
}
