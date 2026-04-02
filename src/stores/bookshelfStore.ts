import { create } from 'zustand';

export type BookshelfNode =
  | { id: string; type: 'category'; name: string; children: BookshelfNode[] }
  | { id: string; type: 'item'; name: string; path: string; isArchive?: boolean };

export interface BookshelfState {
  nodes: BookshelfNode[];
  expandedIds: Set<string>;
  selectedId: string | null;
  addCategory: (parentId: string | null, name: string) => string;
  addItem: (parentId: string | null, path: string, name: string, isArchive?: boolean) => void;
  removeNode: (id: string) => void;
  renameNode: (id: string, name: string) => void;
  moveNode: (id: string, targetParentId: string | null) => void;
  toggleExpand: (id: string) => void;
  setSelectedId: (id: string | null) => void;
  setNodes: (nodes: BookshelfNode[]) => void;
  setExpandedIds: (ids: Set<string>) => void;
  findNode: (id: string) => BookshelfNode | null;
  getParentId: (id: string) => string | null;
  getChildren: (parentId: string | null) => BookshelfNode[];
  /** サブメニュー用: 全カテゴリをフラット化 (id, name, 表示名) */
  getCategoriesForMenu: () => { id: string; name: string; displayName: string }[];
}

function generateId(): string {
  return `bs-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function findNodeIn(nodes: BookshelfNode[], id: string): BookshelfNode | null {
  for (const n of nodes) {
    if (n.id === id) return n;
    if (n.type === 'category') {
      const found = findNodeIn(n.children, id);
      if (found) return found;
    }
  }
  return null;
}

function getChildrenOf(nodes: BookshelfNode[], parentId: string | null): BookshelfNode[] {
  if (!parentId) return nodes;
  const parent = findNodeIn(nodes, parentId);
  if (!parent || parent.type !== 'category') return [];
  return parent.children;
}

function collectCategories(nodes: BookshelfNode[], prefix = ''): { id: string; name: string; displayName: string }[] {
  const result: { id: string; name: string; displayName: string }[] = [];
  for (const n of nodes) {
    if (n.type === 'category') {
      const displayName = prefix ? `${prefix} > ${n.name}` : n.name;
      result.push({ id: n.id, name: n.name, displayName });
      result.push(...collectCategories(n.children, displayName));
    }
  }
  return result;
}

export const useBookshelfStore = create<BookshelfState>((set, get) => ({
  nodes: [],
  expandedIds: new Set(),
  selectedId: null,

  findNode: (id) => findNodeIn(get().nodes, id),
  getParentId: (id) => {
    const { nodes } = get();
    const visit = (list: BookshelfNode[], parent: string | null): string | null | undefined => {
      for (const n of list) {
        if (n.id === id) return parent;
        if (n.type === 'category') {
          const found = visit(n.children, n.id);
          if (found !== undefined) return found;
        }
      }
      return undefined;
    };
    const result = visit(nodes, null);
    return result ?? null;
  },
  getChildren: (parentId) => getChildrenOf(get().nodes, parentId),
  getCategoriesForMenu: () => collectCategories(get().nodes),

  addCategory: (parentId, name) => {
    const id = generateId();
    const newNode: BookshelfNode = { id, type: 'category', name, children: [] };
    set((s) => {
      const dup = (list: BookshelfNode[]): BookshelfNode[] =>
        list.map((n) => (n.type === 'category' ? { ...n, children: dup(n.children) } : { ...n }));
      const insert = (list: BookshelfNode[], intoId: string | null): BookshelfNode[] => {
        if (intoId === null)
          return [...list, newNode];
        return list.map((n) => {
          if (n.id === intoId && n.type === 'category')
            return { ...n, children: [...n.children, newNode] };
          if (n.type === 'category')
            return { ...n, children: insert(n.children, intoId) };
          return n;
        });
      };
      const next = insert(dup(s.nodes), parentId);
      return { nodes: next };
    });
    return id;
  },

  addItem: (parentId, path, name, isArchive) => {
    // 重複チェック: 同じカテゴリ内に同じpathがあればスキップ
    const siblings = getChildrenOf(get().nodes, parentId);
    if (siblings.some(n => n.type === 'item' && n.path === path)) return;

    const id = generateId();
    const newNode: BookshelfNode = { id, type: 'item', name, path, isArchive };
    set((s) => {
      const dup = (list: BookshelfNode[]): BookshelfNode[] =>
        list.map((n) => (n.type === 'category' ? { ...n, children: dup(n.children) } : { ...n }));
      const insert = (list: BookshelfNode[], intoId: string | null): BookshelfNode[] => {
        if (intoId === null) return [...list, newNode];
        return list.map((n) => {
          if (n.id === intoId && n.type === 'category')
            return { ...n, children: [...n.children, newNode] };
          if (n.type === 'category')
            return { ...n, children: insert(n.children, intoId) };
          return n;
        });
      };
      return { nodes: insert(dup(s.nodes), parentId) };
    });
  },

  removeNode: (id) => {
    set((s) => {
      // Collect all descendant IDs to clean up expandedIds
      const collectDescendantIds = (nodes: BookshelfNode[]): string[] => {
        const ids: string[] = [];
        for (const n of nodes) {
          ids.push(n.id);
          if (n.type === 'category') ids.push(...collectDescendantIds(n.children));
        }
        return ids;
      };
      const findNodeById = (nodes: BookshelfNode[]): BookshelfNode | null => {
        for (const n of nodes) {
          if (n.id === id) return n;
          if (n.type === 'category') {
            const found = findNodeById(n.children);
            if (found) return found;
          }
        }
        return null;
      };
      const target = findNodeById(s.nodes);
      const idsToRemove = new Set(
        target ? (target.type === 'category' ? [id, ...collectDescendantIds(target.children)] : [id]) : [id]
      );

      const remove = (list: BookshelfNode[]): BookshelfNode[] =>
        list.filter((n) => n.id !== id).map((n) => (n.type === 'category' ? { ...n, children: remove(n.children) } : n));
      const nextExpanded = new Set([...s.expandedIds].filter(eid => !idsToRemove.has(eid)));
      if (s.selectedId === id) return { nodes: remove(s.nodes), expandedIds: nextExpanded, selectedId: null };
      return { nodes: remove(s.nodes), expandedIds: nextExpanded };
    });
  },

  renameNode: (id, name) => {
    set((s) => {
      const update = (list: BookshelfNode[]): BookshelfNode[] =>
        list.map((n) => (n.id === id ? { ...n, name } : n.type === 'category' ? { ...n, children: update(n.children) } : n));
      return { nodes: update(s.nodes) };
    });
  },

  moveNode: (id, targetParentId) => {
    const node = get().findNode(id);
    if (!node) return;
    const currentParent = get().getParentId(id);
    if (currentParent === targetParentId) return;
    set((s) => {
      const extract = (list: BookshelfNode[]): [BookshelfNode[], BookshelfNode | null] => {
        for (let i = 0; i < list.length; i++) {
          const node = list[i];
          if (node.id === id) {
            const rest = [...list.slice(0, i), ...list.slice(i + 1)];
            return [rest, node];
          }
          if (node.type === 'category') {
            const [nextChildren, found] = extract(node.children);
            if (found)
              return [
                [...list.slice(0, i), { ...node, children: nextChildren }, ...list.slice(i + 1)],
                found,
              ];
          }
        }
        return [list, null];
      };
      const insert = (list: BookshelfNode[], intoId: string | null, item: BookshelfNode): BookshelfNode[] => {
        if (intoId === null) return [...list, item];
        return list.map((n) => {
          if (n.id === intoId && n.type === 'category')
            return { ...n, children: [...n.children, item] };
          if (n.type === 'category')
            return { ...n, children: insert(n.children, intoId, item) };
          return n;
        });
      };
      const [without, extracted] = extract(s.nodes);
      if (!extracted) return s;
      const next = insert(without, targetParentId, extracted);
      return { nodes: next };
    });
  },

  toggleExpand: (id) => {
    set((s) => {
      const next = new Set(s.expandedIds);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return { expandedIds: next };
    });
  },

  setSelectedId: (id) => set({ selectedId: id }),
  setNodes: (nodes) => set({ nodes }),
  setExpandedIds: (ids) => set({ expandedIds: ids }),
}));
