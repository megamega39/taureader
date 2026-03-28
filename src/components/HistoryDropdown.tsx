import { Folder, FileArchive, Monitor, File } from 'lucide-react';
import { useNavigationStore } from '../stores/navigationStore';
import { useEffect, useRef, useState, useLayoutEffect } from 'react';
import { useTranslation } from '../i18n';

interface HistoryDropdownProps {
    direction: 'back' | 'forward';
    onClose: () => void;
    anchorRect: DOMRect | null;
}

export function HistoryDropdown({ direction, onClose, anchorRect }: HistoryDropdownProps) {
    const { t } = useTranslation();
    const history = useNavigationStore((s) => s.history);
    const historyIndex = useNavigationStore((s) => s.historyIndex);
    const jumpToHistory = useNavigationStore((s) => s.jumpToHistory);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const [leftPos, setLeftPos] = useState(0);

    useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
                onClose();
            }
        }
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [onClose]);

    useLayoutEffect(() => {
        if (!anchorRect || !dropdownRef.current) return;
        
        const rect = dropdownRef.current.getBoundingClientRect();
        let targetLeft = anchorRect.left;
        
        // Overflow check
        if (targetLeft + rect.width > window.innerWidth - 10) {
            targetLeft = window.innerWidth - rect.width - 10;
        }
        
        setLeftPos(Math.max(4, targetLeft));
    }, [anchorRect]);

    if (!anchorRect) return null;

    const style: React.CSSProperties = {
        position: 'fixed',
        top: anchorRect.bottom + 4,
        left: leftPos || anchorRect.left, // Fallback to anchor left before measurement
        zIndex: 9999,
        visibility: leftPos ? 'visible' : 'hidden', // Hide until we have a correct position
    };

    const getIcon = (type: string) => {
        switch (type) {
            case 'folder': return <Folder size={14} className="history-type-icon" />;
            case 'archive': return <FileArchive size={14} className="history-type-icon" />;
            case 'pc': return <Monitor size={14} className="history-type-icon" />;
            default: return <File size={14} className="history-type-icon" />;
        }
    };

    const getTypeText = (type: string) => {
        switch (type) {
            case 'folder': return `<${t('fileType.folder')}>`;
            case 'archive': return `<${t('fileType.archive')}>`;
            case 'pc': return '<PC>';
            default: return '';
        }
    };

    // back: show entries before current position (most recent first)
    // forward: show entries after current position
    const filtered = direction === 'back'
        ? history.slice(0, historyIndex).map((entry, i) => ({ entry, originalIndex: i })).reverse()
        : history.slice(historyIndex + 1).map((entry, i) => ({ entry, originalIndex: historyIndex + 1 + i }));

    return (
        <div className="history-dropdown" style={style} ref={dropdownRef}>
            <div className="history-list">
                {filtered.length === 0 && (
                    <div className="history-item" style={{ opacity: 0.5, pointerEvents: 'none' }}>
                        <div className="history-item-check" />
                        <div className="history-item-name">{t('navigation.noHistory')}</div>
                    </div>
                )}
                {filtered.map(({ entry, originalIndex }) => (
                    <div
                        key={`${entry.path}-${originalIndex}`}
                        className="history-item"
                        onClick={() => {
                            jumpToHistory(originalIndex);
                            onClose();
                        }}
                    >
                        <div className="history-item-check" />
                        <div className="history-item-type">
                            {getIcon(entry.type)}
                            <span className="type-label">{getTypeText(entry.type)}</span>
                        </div>
                        <div className="history-item-name" title={entry.path}>
                            {entry.name}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}
