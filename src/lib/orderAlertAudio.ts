export const ORDER_ALERT_SOUND_URL = '/sounds/order-alert.mp3';
export const ORDER_ALERT_LOOP_COUNT = 3;
export const ORDER_ALERT_MUTE_STORAGE_KEY = 'oms_audio_muted';

export interface AudioElementLike {
    currentTime: number;
    volume: number;
    preload: string;
    muted?: boolean;
    play: () => Promise<void> | void;
    pause: () => void;
    load?: () => void;
    addEventListener: (ev: 'ended' | 'error', cb: () => void) => void;
    removeEventListener: (ev: 'ended' | 'error', cb: () => void) => void;
}

export interface OrderAlertLoopController {
    play: (loops?: number) => void;
    stop: () => void;
    unlock: () => void;
    isPlaying: () => boolean;
}

export function createOrderAlertLoopController(
    createAudio: (src: string) => AudioElementLike
): OrderAlertLoopController {
    let audio: AudioElementLike | null = null;
    let active = false;
    let sessionId = 0;
    let currentEndedHandler: (() => void) | null = null;
    let currentErrorHandler: (() => void) | null = null;
    let unlocked = false;

    const getAudio = () => {
        if (!audio) {
            audio = createAudio(ORDER_ALERT_SOUND_URL);
            audio.preload = 'auto';
        }
        return audio;
    };

    const detachListeners = (el: AudioElementLike | null) => {
        if (!el) return;
        if (currentEndedHandler) {
            el.removeEventListener('ended', currentEndedHandler);
            currentEndedHandler = null;
        }
        if (currentErrorHandler) {
            el.removeEventListener('error', currentErrorHandler);
            currentErrorHandler = null;
        }
    };

    const stop = () => {
        sessionId += 1;
        active = false;
        detachListeners(audio);
        if (audio) {
            try {
                audio.pause();
                audio.currentTime = 0;
            } catch {
                // Ignore media state errors
            }
        }
    };

    const play = (loops = ORDER_ALERT_LOOP_COUNT) => {
        const targetLoops = Math.max(1, Math.floor(Number(loops) || ORDER_ALERT_LOOP_COUNT));
        stop();

        const currentSession = sessionId;
        const el = getAudio();
        let completedCount = 0;
        active = true;

        const onEnded = () => {
            if (currentSession !== sessionId) return;
            completedCount += 1;
            if (completedCount < targetLoops) {
                try {
                    el.currentTime = 0;
                    const nextRes = el.play();
                    if (nextRes && typeof nextRes.catch === 'function') {
                        nextRes.catch(() => {
                            if (currentSession === sessionId) stop();
                        });
                    }
                } catch {
                    if (currentSession === sessionId) stop();
                }
            } else {
                active = false;
                detachListeners(el);
            }
        };

        const onError = () => {
            if (currentSession !== sessionId) return;
            active = false;
            detachListeners(el);
        };

        currentEndedHandler = onEnded;
        currentErrorHandler = onError;
        el.addEventListener('ended', onEnded);
        el.addEventListener('error', onError);

        try {
            el.muted = false;
            el.volume = 1;
            el.currentTime = 0;
            const res = el.play();
            if (res && typeof res.catch === 'function') {
                res.catch(() => {
                    if (currentSession === sessionId) {
                        active = false;
                        detachListeners(el);
                    }
                });
            }
        } catch {
            if (currentSession === sessionId) {
                active = false;
                detachListeners(el);
            }
        }
    };

    const unlock = () => {
        if (unlocked || active) return;
        const el = getAudio();
        try {
            el.load?.();
            el.muted = true;
            const res = el.play();
            if (res && typeof res.then === 'function') {
                res.then(() => {
                    unlocked = true;
                    if (!active) {
                        el.pause();
                        el.currentTime = 0;
                        el.muted = false;
                    }
                }).catch(() => {
                    if (!active) {
                        el.muted = false;
                    }
                });
            } else {
                unlocked = true;
                if (!active) {
                    el.pause();
                    el.currentTime = 0;
                    el.muted = false;
                }
            }
        } catch {
            if (!active) {
                el.muted = false;
            }
        }
    };

    return {
        play,
        stop,
        unlock,
        isPlaying: () => active,
    };
}

let sharedController: OrderAlertLoopController | null = null;

function getSharedController(): OrderAlertLoopController | null {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') {
        return null;
    }
    if (!sharedController) {
        sharedController = createOrderAlertLoopController((src) => new Audio(src));
    }
    return sharedController;
}

export function playOrderAlertTone(loops = ORDER_ALERT_LOOP_COUNT): void {
    try {
        getSharedController()?.play(loops);
    } catch {
        // Ignore audio errors when restricted by browser autoplay policy
    }
}

export function stopOrderAlertTone(): void {
    try {
        getSharedController()?.stop();
    } catch {
        // Ignore audio errors
    }
}

export function unlockOrderAlertAudio(): () => void {
    if (typeof window === 'undefined') {
        return () => {};
    }

    const handleGesture = () => {
        getSharedController()?.unlock();
    };

    window.addEventListener('pointerdown', handleGesture, { passive: true, once: true });
    window.addEventListener('keydown', handleGesture, { passive: true, once: true });

    return () => {
        window.removeEventListener('pointerdown', handleGesture);
        window.removeEventListener('keydown', handleGesture);
    };
}
