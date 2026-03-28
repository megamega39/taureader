import { useEffect } from 'react';

/**
 * メニュー表示中にアクセスキー（翻訳文の括弧内の文字）を押すと項目を実行するフック。
 * 例: "エクスプローラで開く(L)" → Lキーで実行
 */
export function useMenuAccessKeys(
  keyMap: Record<string, (() => void) | undefined>,
  active = true
) {
  useEffect(() => {
    if (!active) return;
    const handler = (e: KeyboardEvent) => {
      const key = e.key.toUpperCase();
      const action = keyMap[key];
      if (action) {
        e.preventDefault();
        e.stopPropagation();
        action();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [keyMap, active]);
}
