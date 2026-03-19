import { useRef, useState } from 'react';
import { useMediaLifecycle } from '../hooks/useMediaLifecycle';
import styles from './MediaView.module.css';

interface Props {
    src: string;
    autoPlay: boolean;
    loop: boolean;
    onEnded: () => void;
}

export function MediaAudio({ src, autoPlay, loop, onEnded }: Props) {
    const audioRef = useRef<HTMLAudioElement>(null);
    const [isReady, setIsReady] = useState(false);

    // Using the unified media lifecycle hook
    useMediaLifecycle(audioRef, src, { loop });

    return (
        <div
            className={styles.audioWrap}
            style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: '#0a0a0a',
                overflow: 'hidden',
            }}
        >
            <audio
                ref={audioRef}
                src={src}
                controls
                autoPlay={autoPlay}
                preload="metadata"
                onLoadedData={() => setIsReady(true)}
                onEnded={onEnded}
                className="media-audio"
                style={{
                    width: '100%',
                    maxWidth: 640,
                    opacity: isReady ? 1 : 0,
                    transition: 'opacity 0.2s',
                }}
            />
        </div>
    );
}
