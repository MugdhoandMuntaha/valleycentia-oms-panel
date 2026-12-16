import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    createOrderAlertLoopController,
    ORDER_ALERT_LOOP_COUNT,
    ORDER_ALERT_MUTE_STORAGE_KEY,
    ORDER_ALERT_SOUND_URL,
} from '../src/lib/orderAlertAudio.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function createFakeAudio() {
    const listeners = {
        ended: new Set(),
        error: new Set(),
    };
    return {
        currentTime: 0,
        volume: 1,
        preload: 'none',
        muted: false,
        playCount: 0,
        pauseCount: 0,
        play() {
            this.playCount += 1;
            return Promise.resolve();
        },
        pause() {
            this.pauseCount += 1;
        },
        load() {},
        addEventListener(ev, cb) {
            listeners[ev]?.add(cb);
        },
        removeEventListener(ev, cb) {
            listeners[ev]?.delete(cb);
        },
        emit(ev) {
            for (const cb of [...(listeners[ev] || [])]) {
                cb();
            }
        },
    };
}

describe('Order Alert 3x Loop Audio Notification', () => {
    it('ships the MP3 alert tone in public/sounds and sets loop count to 3', () => {
        assert.equal(ORDER_ALERT_SOUND_URL, '/sounds/order-alert.mp3');
        assert.equal(ORDER_ALERT_LOOP_COUNT, 3);
        assert.equal(ORDER_ALERT_MUTE_STORAGE_KEY, 'oms_audio_muted');

        const mp3Path = path.join(ROOT, 'public/sounds/order-alert.mp3');
        assert.equal(fs.existsSync(mp3Path), true);
        assert.ok(fs.statSync(mp3Path).size > 0);
    });

    it('plays the alert tone exactly 3 times in a loop on ended events', () => {
        const fake = createFakeAudio();
        const ctrl = createOrderAlertLoopController(() => fake);

        ctrl.play(3);
        assert.equal(fake.playCount, 1);
        assert.equal(ctrl.isPlaying(), true);

        fake.emit('ended');
        assert.equal(fake.playCount, 2);
        assert.equal(ctrl.isPlaying(), true);

        fake.emit('ended');
        assert.equal(fake.playCount, 3);
        assert.equal(ctrl.isPlaying(), true);

        fake.emit('ended');
        assert.equal(fake.playCount, 3);
        assert.equal(ctrl.isPlaying(), false);
    });

    it('stops playback mid-loop on stop() and ignores later ended events', () => {
        const fake = createFakeAudio();
        const ctrl = createOrderAlertLoopController(() => fake);

        ctrl.play(3);
        assert.equal(fake.playCount, 1);

        ctrl.stop();
        assert.equal(ctrl.isPlaying(), false);
        assert.ok(fake.pauseCount >= 1);

        fake.emit('ended');
        assert.equal(fake.playCount, 1);
    });

    it('restarts cleanly from loop 1 if play() is triggered again mid-loop', () => {
        const fake = createFakeAudio();
        const ctrl = createOrderAlertLoopController(() => fake);

        ctrl.play(3);
        fake.emit('ended');
        assert.equal(fake.playCount, 2);

        ctrl.play(3);
        assert.equal(fake.playCount, 3);

        fake.emit('ended');
        fake.emit('ended');
        assert.equal(fake.playCount, 5);
        assert.equal(ctrl.isPlaying(), true);

        fake.emit('ended');
        assert.equal(fake.playCount, 5);
        assert.equal(ctrl.isPlaying(), false);
    });

    it('wires useOrderEvents and OrderAlertsBell to the 3x loop alert helpers', () => {
        const hookSrc = fs.readFileSync(path.join(ROOT, 'src/lib/hooks/useOrderEvents.ts'), 'utf8');
        const bellSrc = fs.readFileSync(path.join(ROOT, 'src/components/admin/OrderAlertsBell.tsx'), 'utf8');

        assert.ok(hookSrc.includes('playOrderAlertTone(ORDER_ALERT_LOOP_COUNT)'));
        assert.ok(hookSrc.includes('stopOrderAlertTone()'));
        assert.ok(hookSrc.includes('unlockOrderAlertAudio()'));
        assert.ok(bellSrc.includes('stopOrderAlertTone()'));
        assert.ok(bellSrc.includes('playOrderAlertTone(ORDER_ALERT_LOOP_COUNT)'));
    });
});
