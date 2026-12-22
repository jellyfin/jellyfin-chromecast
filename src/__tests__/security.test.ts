import { describe, test, expect } from 'vitest';
import {
    cssUrl,
    parseAccessToken,
    parseServerAddress,
    redactUrl,
    stringifyRedacted,
    validateSenderAuth
} from '../security';

const TRUNCATED = '...[truncated]';

describe('redactUrl', () => {
    describe('query parameters', () => {
        test.each([
            [
                'api_key between other params',
                'http://srv/v/1/stream.mkv?mediaSourceId=2&api_key=S&static=true',
                'http://srv/v/1/stream.mkv?mediaSourceId=2&api_key=[REDACTED]&static=true'
            ],
            [
                'first param',
                'http://srv/a?token=S',
                'http://srv/a?token=[REDACTED]'
            ],
            [
                'empty value',
                'http://srv/a?a=1&api_key=',
                'http://srv/a?a=1&api_key=[REDACTED]'
            ],
            [
                'value containing =',
                'http://srv/a?api_key=ab=cd&x=1',
                'http://srv/a?api_key=[REDACTED]&x=1'
            ],
            [
                'fragment',
                'http://srv/a#access_token=S&x=1',
                'http://srv/a#access_token=[REDACTED]&x=1'
            ],
            [
                '&amp; entity',
                'http://srv/a?a=1&amp;api_key=S',
                'http://srv/a?a=1&amp;api_key=[REDACTED]'
            ],
            [
                'ApiKey',
                'http://srv/a?ApiKey=S',
                'http://srv/a?ApiKey=[REDACTED]'
            ],
            [
                'API_KEY',
                'http://srv/a?API_KEY=S',
                'http://srv/a?API_KEY=[REDACTED]'
            ],
            [
                'x-emby-token',
                'http://srv/a?X-Emby-Token=S',
                'http://srv/a?X-Emby-Token=[REDACTED]'
            ],
            [
                'authorization',
                'http://srv/a?authorization=S',
                'http://srv/a?authorization=[REDACTED]'
            ],
            [
                'url-encoded names',
                'http://srv/a?api%5Fkey=S&%61ccess_token=S',
                'http://srv/a?api%5Fkey=[REDACTED]&%61ccess_token=[REDACTED]'
            ],
            [
                'several credentials in one url',
                'http://srv/a?api_key=S&x=1&token=T',
                'http://srv/a?api_key=[REDACTED]&x=1&token=[REDACTED]'
            ],
            [
                'two urls in free text',
                'from http://a/x?api_key=S to http://b/y?ApiKey=T',
                'from http://a/x?api_key=[REDACTED] to http://b/y?ApiKey=[REDACTED]'
            ]
        ])('redacts %s', (_name, input, expected) => {
            expect(redactUrl(input)).toBe(expected);
        });

        test.each([
            [
                'names that merely contain a credential name',
                'http://srv/a?max_token_count=5&mytoken=1&api_keys=2'
            ],
            ['malformed percent-encoding', 'http://srv/a?%E0%A4%A=1'],
            [
                'urls without credentials',
                'https://srv/Items/1/Images/Backdrop?tag=abc'
            ]
        ])('leaves %s alone', (_name, input) => {
            expect(redactUrl(input)).toBe(input);
        });
    });

    describe('userinfo', () => {
        test.each([
            [
                'user and password',
                'server:http://bob:hunter2@srv:8096/jf',
                'server:http://[REDACTED]@srv:8096/jf'
            ],
            ['user only', 'https://bob@srv/', 'https://[REDACTED]@srv/'],
            [
                'http: without slashes',
                'http:u:p@srv/x',
                'http:[REDACTED]@srv/x'
            ],
            [
                'http: with one slash',
                'http:/u:p@srv/x',
                'http:/[REDACTED]@srv/x'
            ],
            [
                'http: with backslashes',
                'http:\\\\u:p@srv/x',
                'http:\\\\[REDACTED]@srv/x'
            ],
            ['other schemes', 'git+ssh://x:y@h', 'git+ssh://[REDACTED]@h']
        ])('redacts %s', (_name, input, expected) => {
            expect(redactUrl(input)).toBe(expected);
        });

        test.each([
            'http://srv/a@b mail@example.com',
            'see http://srv:8096 and a@b',
            'mailto:bob@example.com'
        ])('leaves @ outside userinfo alone in %j', (input) => {
            expect(redactUrl(input)).toBe(input);
        });
    });

    describe('truncation', () => {
        test('keeps input of exactly the limit intact', () => {
            const input = 'x'.repeat(4096);

            expect(redactUrl(input)).toBe(input);
        });

        test('truncates longer input to the limit', () => {
            expect(redactUrl('x'.repeat(4097))).toBe(
                `${'x'.repeat(4096)}${TRUNCATED}`
            );
        });

        test('drops a secret past the cut', () => {
            expect(redactUrl(`${'x'.repeat(5000)}?api_key=SECRET`)).toBe(
                `${'x'.repeat(4096)}${TRUNCATED}`
            );
        });

        test('redacts a secret cut in the middle of its value', () => {
            const prefix = 'x'.repeat(4096 - '?api_key=SEC'.length);
            const out = redactUrl(`${prefix}?api_key=SECRETVALUE`);

            expect(out).toBe(`${prefix}?api_key=[REDACTED]${TRUNCATED}`);
        });

        test('leaves no value behind when the cut splits the name', () => {
            const prefix = 'x'.repeat(4096 - '?api_'.length);

            expect(redactUrl(`${prefix}?api_key=SECRET`)).toBe(
                `${prefix}?api_${TRUNCATED}`
            );
        });
    });

    // Every sender message is redacted before validation, so hostile input
    // must not be able to stall the receiver. Compare how the time grows with
    // the input instead of using a wall-clock budget: linear code grows ~4x
    // from 1k to 4k characters, the old quadratic regexes ~16x.
    describe('performance', () => {
        const timeFor = (input: string): number => {
            let best = Infinity;

            // The best of several runs filters out GC pauses and noise.
            for (let run = 0; run < 5; run++) {
                const start = performance.now();

                for (let i = 0; i < 50; i++) {
                    redactUrl(input);
                }

                best = Math.min(best, performance.now() - start);
            }

            return best;
        };

        test.each([
            ['letters', (n: number): string => 'a'.repeat(n)],
            ['question marks', (n: number): string => '?'.repeat(n)],
            ['scheme prefix', (n: number): string => `http://${'a'.repeat(n)}`],
            [
                'userinfo without @',
                (n: number): string => `http://${'u:p'.repeat(n / 3)}`
            ]
        ])('stays linear on hostile %s', (_name, make) => {
            timeFor(make(512)); // warm up the JIT

            const small = timeFor(make(1024));
            const large = timeFor(make(4096));

            expect(large / Math.max(small, 0.5)).toBeLessThan(8);
        });
    });
});

describe('stringifyRedacted', () => {
    test('redacts credential fields at any depth and in urls', () => {
        expect(
            JSON.parse(
                stringifyRedacted({
                    accessToken: 'S',
                    command: 'PlayNow',
                    options: {
                        headers: { Authorization: 'S', 'X-Emby-Token': 'S' },
                        url: 'http://srv/a?api_key=S'
                    },
                    serverAddress: 'http://srv'
                })
            )
        ).toStrictEqual({
            accessToken: '[REDACTED]',
            command: 'PlayNow',
            options: {
                headers: {
                    Authorization: '[REDACTED]',
                    'X-Emby-Token': '[REDACTED]'
                },
                url: 'http://srv/a?api_key=[REDACTED]'
            },
            serverAddress: 'http://srv'
        });
    });

    test.each([
        'accessToken',
        'access_token',
        'api_key',
        'apiKey',
        'ApiKey',
        'token',
        'X-Emby-Token',
        'X-MediaBrowser-Token',
        'Authorization'
    ])('redacts the %s key', (key) => {
        expect(JSON.parse(stringifyRedacted({ [key]: 'S' }))).toStrictEqual({
            [key]: '[REDACTED]'
        });
    });

    test('redacts a credential key holding an object or array', () => {
        expect(
            JSON.parse(
                stringifyRedacted({ apiKey: ['S'], token: { value: 'S' } })
            )
        ).toStrictEqual({ apiKey: '[REDACTED]', token: '[REDACTED]' });
    });

    test('redacts inside arrays and keeps non-credential keys', () => {
        expect(
            JSON.parse(
                stringifyRedacted([
                    { max_token_count: 1, token: 'S' },
                    'a?api_key=S'
                ])
            )
        ).toStrictEqual([
            { max_token_count: 1, token: '[REDACTED]' },
            'a?api_key=[REDACTED]'
        ]);
    });

    test('redacts a top-level string', () => {
        expect(stringifyRedacted('http://srv/a?api_key=S')).toBe(
            '"http://srv/a?api_key=[REDACTED]"'
        );
    });

    test('redacts userinfo and truncates long values', () => {
        const out = JSON.parse(
            stringifyRedacted({
                long: 'x'.repeat(5000),
                serverAddress: 'http://bob:hunter2@srv'
            })
        );

        expect(out.serverAddress).toBe('http://[REDACTED]@srv');
        expect(out.long).toBe(`${'x'.repeat(4096)}${TRUNCATED}`);
    });

    test.each([
        [
            'cycles',
            ((): unknown => {
                const cyclic: Record<string, unknown> = {};

                cyclic.self = cyclic;

                return cyclic;
            })()
        ],
        ['BigInt', { n: BigInt(1) }],
        [
            'a throwing toJSON',
            {
                toJSON: (): never => {
                    throw new Error('nope');
                }
            }
        ]
    ])('returns a placeholder for %s', (_name, value) => {
        expect(stringifyRedacted(value)).toBe('"[unserializable]"');
    });
});

describe('parseServerAddress', () => {
    test.each([
        'http://192.168.1.2:8096',
        'https://jellyfin.example.com/jf',
        'http://[::1]:8096',
        'HTTPS://Jelly.Example.com:8920/jf/',
        'https://jellyfin.例え.jp',
        'https://xn--r8jz45g.jp',
        'http://h/my%20jf',
        // Percent-encoded control characters are inert in a path.
        'http://h/a%0d%0ab'
    ])('accepts %j unchanged', (address) => {
        expect(parseServerAddress(address)).toBe(address);
    });

    test.each([
        ['javascript: url', 'javascript:alert(1)'],
        ['data: url', 'data:text/html,<script>alert(1)</script>'],
        ['file: url', 'file:///etc/passwd'],
        ['ftp: url', 'ftp://srv'],
        ['text', 'not a url'],
        ['empty string', ''],
        ['relative path', '/relative/path'],
        ['leading space', ' http://srv'],
        ['inner space', 'http://a b'],
        ['trailing newline', 'http://srv\n'],
        ['tab', 'http://sr\tv'],
        ['missing slashes', 'http:srv'],
        ['backslashes', 'http:\\\\srv'],
        ['missing host', 'http://'],
        ['uppercase with one slash', 'HTTP:/srv'],
        ['user and password', 'http://user:pass@srv'],
        ['user only', 'http://user@srv'],
        ['empty userinfo', 'http://@srv'],
        ['empty user and password', 'http://:@srv'],
        ['query', 'http://srv?x=1'],
        ['empty query', 'http://srv?'],
        ['fragment', 'http://srv#f'],
        ['empty fragment', 'http://srv#'],
        ['DEL', 'http://srv\x7f'],
        ['C1 control', 'http://srv\x85'],
        // These pass the character check but not the URL parser.
        ['out-of-range port', 'http://srv:99999'],
        ['unclosed IPv6 literal', 'http://['],
        ['double quote', 'http://srv/a"b'],
        ['single quote', "http://srv/it's"],
        ['angle brackets', 'http://srv/<x>'],
        ['backtick', 'http://srv/`x`'],
        ['zero-width space', 'http://sr​v'],
        ['bidi override', 'http://srv/‮x'],
        ['line separator', 'http://srv '],
        ['paragraph separator', 'http://srv '],
        ['byte order mark', '﻿http://srv']
    ])('rejects %s', (_name, address) => {
        expect(parseServerAddress(address)).toBeNull();
    });

    test.each([undefined, 42, { href: 'http://srv' }])(
        'rejects non-string %j',
        (value) => {
            expect(parseServerAddress(value)).toBeNull();
        }
    );
});

describe('parseAccessToken', () => {
    test.each(['0123456789abcdef0123456789abcdef', 'Abc-._~9'])(
        'accepts %s',
        (token) => {
            expect(parseAccessToken(token)).toBe(token);
        }
    );

    test.each([
        '',
        'abc&api_key=x',
        'abc#x',
        'a b',
        'a"b',
        'a\nb',
        'x'.repeat(513)
    ])('rejects %j', (token) => {
        expect(parseAccessToken(token)).toBeNull();
    });

    test.each([undefined, 123])('rejects non-string %j', (value) => {
        expect(parseAccessToken(value)).toBeNull();
    });
});

describe('validateSenderAuth', () => {
    const token = '0123456789abcdef0123456789abcdef';

    test('returns the validated values', () => {
        expect(
            validateSenderAuth({
                accessToken: token,
                serverAddress: 'https://srv/jf'
            })
        ).toStrictEqual({
            accessToken: token,
            serverAddress: 'https://srv/jf'
        });
    });

    test.each([
        [
            'an address with credentials',
            { accessToken: token, serverAddress: 'http://u:p@srv' },
            'serverAddress'
        ],
        ['a missing address', { accessToken: token }, 'serverAddress'],
        [
            'a token with query syntax',
            { accessToken: 'a&b', serverAddress: 'http://srv' },
            'accessToken'
        ],
        ['a missing token', { serverAddress: 'http://srv' }, 'accessToken']
    ])('rejects %s without echoing values', (_name, data, field) => {
        const result = validateSenderAuth(data);

        expect(result).toHaveProperty('error');
        expect(JSON.stringify(result)).toContain(field);
        expect(JSON.stringify(result)).not.toMatch(/u:p|a&b/);
    });
});

describe('cssUrl', () => {
    /**
     * The quoted body of a url("...") value.
     * @param value - css url() value
     * @returns text between the quotes
     */
    const body = (value: string): string => {
        expect(value.startsWith('url("')).toBe(true);
        expect(value.endsWith('")')).toBe(true);

        return value.slice(5, -2);
    };

    test('quotes plain urls', () => {
        expect(cssUrl('http://srv/a.jpg?tag=1')).toBe(
            'url("http://srv/a.jpg?tag=1")'
        );
    });

    test('quotes an empty url', () => {
        expect(cssUrl('')).toBe('url("")');
    });

    test.each([
        ['a quote', 'a"b', 'a\\22 b'],
        ['a backslash', 'x\\y', 'x\\5c y'],
        ['a newline', 'a\nb', 'a\\a b'],
        ['a carriage return and form feed', 'a\r\fb', 'a\\d \\c b'],
        // The space ends the escape, so a following hex digit isn't absorbed.
        ['a backslash before hex digits', '\\22', '\\5c 22']
    ])('escapes %s', (_name, input, expected) => {
        expect(body(cssUrl(input))).toBe(expected);
    });

    test.each([
        'http://srv/a"),url(x)',
        'a");background:red;/*',
        'a"}body{color:red}',
        'a\\"); x'
    ])('keeps %j inside the string', (input) => {
        // Every quote in the body must be escaped, so the string can't end early.
        expect(body(cssUrl(input))).not.toContain('"');
    });
});
