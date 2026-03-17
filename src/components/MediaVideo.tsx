import { useRef, useEffect } from 'react';
import { useMediaLifecycle } from '../hooks/useMediaLifecycle';

interface Props {
    src: string;
    autoPlay: boolean;
    loop: boolean;
    onEnded: () => void;
}

export function MediaVideo({ src, autoPlay, loop, onEnded }: Props) {
    const videoRef = useRef<HTMLVideoElement>(null);

    // Using the unified media lifecycle hook
    useMediaLifecycle(videoRef, src, { loop });

    useEffect(() => {
        const el = videoRef.current;
        if (!el) return;

        // Diagnostic: Check HEVC support
        const canPlayHEVC = el.canPlayType('video/mp4; codecs="hvc1"');
        console.log('[MediaVideo] Codec Support - HEVC (H.265):', canPlayHEVC || 'not supported');
        const canPlayAVC = el.canPlayType('video/mp4; codecs="avc1.42E01E"');
        console.log('[MediaVideo] Codec Support - AVC (H.264):', canPlayAVC || 'not supported');
    }, [src]);

    return (
        <div className="media-video-wrap" style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: '#000',
            overflow: 'hidden'
        }}>
            <video
                ref={videoRef}
                src={src}
                controls
                autoPlay={autoPlay}
                preload="metadata"
                onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    console.log('[MediaVideo] Metadata Loaded:', {
                        src: v.currentSrc,
                        dimensions: `${v.videoWidth}x${v.videoHeight}`,
                        duration: v.duration
                    });
                }}
                onLoadedData={() => { }}
                onCanPlay={() => { }}
                onPlaying={(e) => {
                    const v = e.currentTarget;
                    console.log('[MediaVideo] Playing:', {
                        hasVideo: v.videoWidth > 0,
                        dimensions: `${v.videoWidth}x${v.videoHeight}`
                    });
                }}
                onEnded={onEnded}
                onError={(e) => {
                    const video = e.currentTarget;
                    console.error('[MediaVideo] Playback Error:', {
                        code: video.error?.code,
                        message: video.error?.message,
                        src: video.src,
                        networkState: video.networkState,
                        readyState: video.readyState
                    });
                }}
                className="media-video"
                style={{
                    display: 'block',
                    maxWidth: '100%',
                    maxHeight: '100%',
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain',
                    opacity: 1,
                    transition: 'opacity 0.2s'
                }}
            />
        </div>
    );
}
