import React from 'react';
import { ArrowLeft, ArrowRight, CornerLeftUp, RefreshCw, List, LayoutGrid, Search } from 'lucide-react';
import { useNavigationStore } from '../stores/navigationStore';
import { useMediaStore } from '../stores/mediaStore';

export const MainToolbar: React.FC<{ onOpenFolder: () => void }> = ({ onOpenFolder }) => {
  const currentPath = useNavigationStore((s) => s.currentPath);
  const setCurrentPath = useNavigationStore((s) => s.setCurrentPath);
  const goNext = useMediaStore((s) => s.goNext);
  const goPrev = useMediaStore((s) => s.goPrev);

  return (
    <div className="main-toolbar">
      <div className="toolbar-group">
        <button className="toolbar-icon-btn" onClick={goPrev} title="戻る">
          <ArrowLeft size={18} />
          <span className="btn-label">戻る</span>
        </button>
        <button className="toolbar-icon-btn" onClick={goNext} title="進む">
          <ArrowRight size={18} />
        </button>
        <button className="toolbar-icon-btn" title="上へ">
          <CornerLeftUp size={18} />
        </button>
        <button className="toolbar-icon-btn" title="更新">
          <RefreshCw size={16} />
        </button>
      </div>

      <div className="toolbar-sep" />

      <div className="address-bar-container">
        <div className="address-icon">
          <Search size={14} />
        </div>
        <input
          type="text"
          className="address-input"
          value={currentPath ?? ''}
          onChange={(e) => setCurrentPath(e.target.value)}
        />
        <button className="address-go-btn" onClick={onOpenFolder}>移動</button>
      </div>

      <div className="toolbar-sep" />

      <div className="toolbar-group">
        <button className="toolbar-icon-btn active" title="リスト表示">
          <List size={18} />
        </button>
        <button className="toolbar-icon-btn" title="グリッド表示">
          <LayoutGrid size={18} />
        </button>
      </div>
    </div>
  );
};
