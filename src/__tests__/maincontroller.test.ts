// @vitest-environment jsdom
import { describe, beforeAll, beforeEach, test, expect, vi } from 'vitest';
import { createCastStub, type CastStub } from './castMock';

// maincontroller wires itself into the receiver framework on import, so its
// collaborators are replaced and `cast` is stubbed before importing it.
vi.mock('../helpers', () => ({
    broadcastToMessageBus: vi.fn(),
    getCurrentPositionTicks: vi.fn(),
    getInstantMixItems: vi.fn(),
    getMetadata: vi.fn(),
    getReportingParams: vi.fn(),
    getShuffleItems: vi.fn(),
    getStreamByIndex: vi.fn(),
    TicksPerSecond: 10000000,
    ticksToSeconds: vi.fn(),
    translateRequestedItems: vi.fn()
}));
vi.mock('../components/jellyfinActions', () => ({
    detectBitrate: vi.fn(() => Promise.resolve(10000000)),
    play: vi.fn(),
    reportPlaybackProgress: vi.fn(),
    reportPlaybackStart: vi.fn(),
    reportPlaybackStopped: vi.fn()
}));
vi.mock('../components/deviceprofileBuilder', () => ({
    getDeviceProfile: vi.fn(() => ({}))
}));
vi.mock('../components/codecSupportHelper', () => ({
    getMaxBitrateSupport: vi.fn(() => 120000000)
}));
vi.mock('../components/playbackManager', () => ({
    PlaybackManager: {
        playbackState: {},
        resetPlaybackScope: vi.fn(),
        setPlayerManager: vi.fn()
    }
}));
vi.mock('../components/commandHandler', () => ({
    CommandHandler: { configure: vi.fn(), processMessage: vi.fn() }
}));
vi.mock('@jellyfin/sdk/lib/utils/api', () => ({
    getSessionApi: vi.fn(() => ({
        postFullCapabilities: vi.fn(() => Promise.resolve())
    })),
    getUserLibraryApi: vi.fn()
}));

const TOKEN = '0123456789abcdef0123456789abcdef';

type MessageListener = (event: { data: unknown; senderId: string }) => void;

let processMessage: typeof import('../components/maincontroller').processMessage;
let messageListener: MessageListener;
let helpers: typeof import('../helpers');
let JellyfinApi: typeof import('../components/jellyfinApi').JellyfinApi;
let CommandHandler: typeof import('../components/commandHandler').CommandHandler;

const validMessage = (
    overrides: Record<string, unknown> = {}
): Record<string, unknown> => ({
    accessToken: TOKEN,
    command: 'Identify',
    options: {},
    serverAddress: 'http://srv:8096',
    ...overrides
});

/**
 * Everything the receiver wrote to the console so far, as one string.
 * @returns console output
 */
const consoleOutput = (): string =>
    (['log', 'debug', 'info', 'warn', 'error'] as const)
        .flatMap((method) => vi.mocked(console[method]).mock.calls)
        .map((args) => args.map(String).join(' '))
        .join('\n');

beforeAll(async () => {
    const cast: CastStub = createCastStub();
    const context: CastStub = createCastStub();

    context.addCustomMessageListener = (
        _namespace: string,
        listener: MessageListener
    ): void => {
        messageListener = listener;
    };
    cast.framework.CastReceiverContext.getInstance = (): CastStub => context;
    vi.stubGlobal('cast', cast);

    ({ processMessage } = await import('../components/maincontroller'));
    helpers = await import('../helpers');
    ({ JellyfinApi } = await import('../components/jellyfinApi'));
    ({ CommandHandler } = await import('../components/commandHandler'));
});

beforeEach(() => {
    vi.clearAllMocks();

    for (const method of ['log', 'debug', 'info', 'warn', 'error'] as const) {
        vi.spyOn(console, method).mockImplementation(() => undefined);
    }

    vi.spyOn(JellyfinApi, 'setServerInfo');
});

describe('processMessage', () => {
    test('passes the validated server address and token on', () => {
        processMessage(validMessage({ receiverName: 'TV' }));

        expect(JellyfinApi.setServerInfo).toHaveBeenCalledWith(
            TOKEN,
            'http://srv:8096',
            'TV'
        );
        expect(CommandHandler.processMessage).toHaveBeenCalledOnce();
        expect(helpers.broadcastToMessageBus).not.toHaveBeenCalled();
    });

    test.each([
        ['javascript: address', { serverAddress: 'javascript:alert(1)' }],
        ['address with credentials', { serverAddress: 'http://u:p@srv' }],
        ['token with query syntax', { accessToken: 'a&api_key=b' }],
        ['non-string token', { accessToken: { toString: (): string => TOKEN } }]
    ])('rejects a %s without using it', (_name, overrides) => {
        processMessage(validMessage(overrides));

        expect(JellyfinApi.setServerInfo).not.toHaveBeenCalled();
        expect(CommandHandler.processMessage).not.toHaveBeenCalled();
        expect(helpers.broadcastToMessageBus).toHaveBeenCalledOnce();

        const [message] = vi.mocked(helpers.broadcastToMessageBus).mock
            .calls[0];

        expect(message).toMatchObject({ type: 'error' });
        expect(JSON.stringify(message)).not.toMatch(/javascript|u:p|api_key/);
        expect(consoleOutput()).not.toMatch(/javascript|u:p|api_key=b/);
    });
});

describe('sender message listener', () => {
    test('never logs the access token', () => {
        messageListener({
            data: JSON.stringify(
                validMessage({
                    options: {
                        items: [{ Id: '1' }],
                        url: `http://srv/a?api_key=${TOKEN}`
                    }
                })
            ),
            senderId: 'sender'
        });

        expect(JellyfinApi.setServerInfo).toHaveBeenCalled();
        expect(consoleOutput()).toContain('Received message');
        expect(consoleOutput()).not.toContain(TOKEN);
    });

    test('does not log credentials in a rejected server address', () => {
        messageListener({
            data: validMessage({ serverAddress: 'http://bob:hunter2@srv' }),
            senderId: 'sender'
        });

        expect(JellyfinApi.setServerInfo).not.toHaveBeenCalled();
        expect(consoleOutput()).not.toContain('hunter2');
    });
});
