import { beforeEach, describe, expect, test, vi } from 'vitest';
import '../maincontroller';
import { reportPlaybackStopped } from '../jellyfinActions';
import { PlaybackManager } from '../playbackManager';

const { listeners, stub } = vi.hoisted(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const listeners = new Map<string, (event?: any) => void>();

    // Can be called, constructed, and has any property not in members.
    const stub = (members: Record<string, any> = {}): any =>
        new Proxy(vi.fn(), {
            apply: () => stub(),
            construct: () => stub(),
            get: (_, name: string) => members[name] ?? stub()
        });
    /* eslint-enable @typescript-eslint/no-explicit-any */

    const playerManager = stub({
        addEventListener: listeners.set.bind(listeners),
        getCurrentTimeSec: () => 286.028514,
        getMediaInformation: () => null
    });

    vi.stubGlobal('window', { addEventListener: vi.fn() });
    vi.stubGlobal('cast', {
        framework: stub({
            CastReceiverContext: {
                getInstance: () =>
                    stub({ getPlayerManager: () => playerManager })
            },
            events: {
                category: {},
                EventType: {
                    ENDED: 'ENDED',
                    MEDIA_FINISHED: 'MEDIA_FINISHED'
                }
            }
        })
    });

    return { listeners, stub };
});

vi.mock('../documentManager', () => ({ DocumentManager: stub() }));
vi.mock('../jellyfinActions', () => ({
    reportPlaybackStopped: vi.fn(),
    stopPingInterval: vi.fn()
}));

describe('reporting that playback stopped', () => {
    beforeEach(() => {
        vi.mocked(reportPlaybackStopped).mockClear();
        PlaybackManager.playbackState.itemId = 'itemId';
    });

    test('should report an item that plays to the end once', () => {
        listeners.get('ENDED')?.();
        listeners.get('MEDIA_FINISHED')?.({
            currentMediaTime: 286.028514,
            endedReason: 'END_OF_STREAM'
        });

        expect(reportPlaybackStopped).toHaveBeenCalledOnce();
        expect(reportPlaybackStopped).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ ItemId: 'itemId' })
        );
    });

    test('should report whole ticks when stopped by the user', () => {
        listeners.get('MEDIA_FINISHED')?.({
            currentMediaTime: 286.028514,
            endedReason: 'STOPPED'
        });

        expect(reportPlaybackStopped).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ PositionTicks: 2860285140 })
        );
    });
});
