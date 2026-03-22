import { useRef, useEffect, useState, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useMediaLifecycle } from '../hooks/useMediaLifecycle';
import { useTranslation } from '../i18n';
import { openPath } from '@tauri-apps/plugin-opener';
import { constructMediaUrl } from '../services/base.api';

interface Props {
    src: string;
    filePath?: string;
    autoPlay: boolean;
    loop: boolean;
    onEnded: () => void;
}

type TranscodeState = 'idle' | 'transcoding' | 'done' | 'failed' | 'no-ffmpeg';

export function MediaVideo({ src, filePath, autoPlay, loop, onEnded }: Props) {
    const { t } = useTranslation();
    const videoRef = useRef<HTMLVideoElement>(null);
    const [codecError, setCodecError] = useState(false);
    const [transcodeState, setTranscodeState] = useState<TranscodeState>('idle');
    const [transcodedSrc, setTranscodedSrc] = useState<string | null>(null);

    // The actual src to use (transcoded or original)
    const activeSrc = transcodedSrc ?? src;

    useMediaLifecycle(videoRef, activeSrc, { loop });

    // Reset state when src changes
    useEffect(() => {
        setCodecError(false);
        setTranscodeState('idle');
        setTranscodedSrc(null);
    }, [src]);

    // Auto-transcode when codec error is detected
    const startTranscode = useCallback(async () => {
        if (!filePath) return;

        // Check if ffmpeg is available
        try {
            const hasFfmpeg = await invoke<boolean>('has_ffmpeg');
            if (!hasFfmpeg) {
                setTranscodeState('no-ffmpeg');
                return;
            }
        } catch {
            setTranscodeState('no-ffmpeg');
            return;
        }

        setTranscodeState('transcoding');
        try {
            const transcodedPath = await invoke<string>('transcode_video', { path: filePath });
            const url = constructMediaUrl(transcodedPath);
            setTranscodedSrc(url);
            setTranscodeState('done');
            setCodecError(false);
        } catch (e) {
            console.error('[MediaVideo] Transcode failed:', e);
            setTranscodeState('failed');
        }
    }, [filePath]);

    const handleOpenExternal = useCallback(async () => {
        if (!filePath) return;
        try {
            await openPath(filePath);
        } catch (e) {
            console.error('[MediaVideo] Failed to open externally:', e);
        }
    }, [filePath]);

    const handleCodecError = useCallback(() => {
        setCodecError(true);
        // Auto-start transcoding
        startTranscode();
    }, [startTranscode]);

    return (
        <div className="media-video-wrap" style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: '#000',
            overflow: 'hidden',
            position: 'relative',
        }}>
            <video
                ref={videoRef}
                src={activeSrc}
                controls
                autoPlay={autoPlay}
                preload="metadata"
                onPlaying={(e) => {
                    const v = e.currentTarget;
                    if (v.videoWidth === 0 && v.videoHeight === 0 && !transcodedSrc) {
                        handleCodecError();
                    }
                }}
                onEnded={onEnded}
                onError={() => {}}
                className="media-video"
                style={{
                    display: 'block',
                    maxWidth: '100%',
                    maxHeight: '100%',
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain',
                }}
            />
            {codecError && transcodeState !== 'done' && (
                <div style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: 'rgba(0, 0, 0, 0.85)',
                    color: '#fff',
                    gap: 12,
                    padding: 24,
                    zIndex: 10,
                }}>
                    {transcodeState === 'transcoding' && (
                        <>
                            <div style={{
                                width: 32, height: 32,
                                border: '3px solid #555',
                                borderTopColor: '#0078d4',
                                borderRadius: '50%',
                                animation: 'spin 0.8s linear infinite',
                            }} />
                            <div style={{ fontSize: 14 }}>
                                {t('media.codecTranscoding')}
                            </div>
                        </>
                    )}
                    {transcodeState === 'failed' && (
                        <>
                            <div style={{ fontSize: 14, fontWeight: 600 }}>
                                {t('media.codecTranscodeFailed')}
                            </div>
                            {filePath && (
                                <button onClick={handleOpenExternal} style={btnStyle}>
                                    {t('media.codecOpenExternal')}
                                </button>
                            )}
                        </>
                    )}
                    {transcodeState === 'no-ffmpeg' && (
                        <>
                            <div style={{ fontSize: 14, fontWeight: 600, textAlign: 'center' }}>
                                {t('media.codecUnsupported')}
                            </div>
                            <div style={{ fontSize: 12, color: '#aaa', textAlign: 'center', maxWidth: 400 }}>
                                {t('media.codecNoFfmpeg')}
                            </div>
                            {filePath && (
                                <button onClick={handleOpenExternal} style={btnStyle}>
                                    {t('media.codecOpenExternal')}
                                </button>
                            )}
                        </>
                    )}
                </div>
            )}
        </div>
    );
}

const btnStyle: React.CSSProperties = {
    padding: '6px 16px',
    fontSize: 12,
    background: '#444',
    color: '#fff',
    border: '1px solid #666',
    borderRadius: 4,
    cursor: 'pointer',
    marginTop: 4,
};
