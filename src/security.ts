/**
 * Small, dependency free helpers for handling untrusted input and keeping
 * credentials out of logs.
 */

const REDACTED = '[REDACTED]';

// Object keys whose values must never be logged.
const SENSITIVE_KEY =
    /^(access_?token|api_?key|token|x-emby-token|x-mediabrowser-token|authorization)$/i;

// Matches name=value pairs in a query string or fragment (also after the
// "&amp;" entity). Whether the name is a credential is decided in redactUrl,
// after URL-decoding, so that e.g. "api%5Fkey" is caught.
// A separator can't be part of a name, so every candidate match is scanned
// at most once and the regex stays linear on hostile input like "????...".
const QUERY_PARAM = /([?&;#])([^=&#;?\s"']+)=([^&#\s"']*)/g;

// Matches "user:pass@" userinfo after "scheme://", and after the sloppy
// "http:", "http:/" and "http:\\" forms the URL parser also accepts for
// http(s). The scheme and userinfo lengths are bounded so the regex stays
// linear on hostile input like "aaaa..." (lookbehind would also work, but
// needs Chrome 62 and can't be transpiled for older Cast firmware).
const USERINFO =
    /([a-z][a-z\d+.-]{0,31}:\/\/|https?:[\\/]*)[^\s/\\?#@]{1,256}@/gi;

// Longer strings are truncated before redaction and logging; senders never
// legitimately send anything near this size.
const MAX_LOGGED_LENGTH = 4096;

/**
 * URL-decode a query parameter name, falling back to the raw name.
 * @param key - raw parameter name
 * @returns decoded name
 */
function decodeKey(key: string): string {
    try {
        return decodeURIComponent(key);
    } catch {
        return key;
    }
}

/**
 * Redact credentials carried as query parameters (e.g. api_key) or userinfo
 * in a string, truncating very long input. Works on full urls as well as on
 * free text containing urls.
 * @param value - url or text that may contain a url
 * @returns the same text with credential values replaced
 */
export function redactUrl(value: string): string {
    const truncated = value.length > MAX_LOGGED_LENGTH;
    const redacted = (truncated ? value.slice(0, MAX_LOGGED_LENGTH) : value)
        .replace(USERINFO, `$1${REDACTED}@`)
        .replace(QUERY_PARAM, (match, sep: string, key: string) =>
            SENSITIVE_KEY.test(decodeKey(key))
                ? `${sep}${key}=${REDACTED}`
                : match
        );

    // Appended after redaction, so a credential at the cut can't swallow it.
    return truncated ? `${redacted}...[truncated]` : redacted;
}

/**
 * Serialize a value to JSON for logging, with credential fields and
 * credential query parameters redacted.
 * @param value - value to serialize, usually a sender message
 * @returns redacted JSON string
 */
export function stringifyRedacted(value: unknown): string {
    try {
        return JSON.stringify(value, (key: string, field: unknown) => {
            if (key && SENSITIVE_KEY.test(key)) {
                return REDACTED;
            }

            if (typeof field === 'string') {
                return redactUrl(field);
            }

            return field;
        });
    } catch {
        // Logging must never throw (cycles, BigInt, throwing toJSON).
        return '"[unserializable]"';
    }
}

/**
 * Validate a server address supplied by a sender.
 * Only absolute http: and https: urls are accepted, without whitespace,
 * control or invisible format characters, backslashes, quotes, angle
 * brackets, userinfo, query string or fragment, since api paths are appended
 * to the address as a string.
 * @param value - candidate server address
 * @returns the unmodified address if valid, otherwise null
 */
export function parseServerAddress(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null;
    }

    // The URL parser silently strips leading whitespace, tabs and newlines and
    // accepts "http:host" or backslashes, but the value is later concatenated
    // as a string, so require a canonical form.
    if (!/^https?:\/\/[\x21-\x5b\x5d-\x7e\xa0-\uffff]+$/i.test(value)) {
        return null;
    }

    let url: URL;

    try {
        url = new URL(value);
    } catch {
        return null;
    }

    // Real senders never send these; fetch and Chromium refuse urls with
    // credentials anyway, and a query or fragment breaks appended api paths.
    if (url.username || url.password || url.search || url.hash) {
        return null;
    }

    // "?" and "#" alone leave search and hash empty, and "http://@host" leaves
    // username and password empty.
    if (/[?#]/.test(value) || /^https?:\/\/[^/]*@/i.test(value)) {
        return null;
    }

    // Real addresses are percent-encoded by the server and sender, so quotes,
    // angle brackets and invisible format characters (zero-width, bidi
    // controls, line/paragraph separators, BOM) only ever come from spoofing
    // or injection attempts.
    if (/["'<>`\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/.test(value)) {
        return null;
    }

    return value;
}

/**
 * Validate an access token supplied by a sender. Jellyfin tokens are 32 hex
 * characters; this accepts any run of url-unreserved characters so the token
 * can't inject query parameters or break out of a quoted header value.
 * @param value - candidate access token
 * @returns the token if valid, otherwise null
 */
export function parseAccessToken(value: unknown): string | null {
    if (typeof value !== 'string' || !/^[A-Za-z0-9._~-]{1,512}$/.test(value)) {
        return null;
    }

    return value;
}

export interface SenderAuth {
    serverAddress: string;
    accessToken: string;
}

/**
 * Validate the server address and access token of a sender message.
 * Error messages never echo the rejected values, which may hold credentials.
 * @param data - raw sender message
 * @param data.serverAddress - candidate server address
 * @param data.accessToken - candidate access token
 * @returns the validated values, or an error message for the sender
 */
export function validateSenderAuth(data: {
    serverAddress?: unknown;
    accessToken?: unknown;
}): SenderAuth | { error: string } {
    const serverAddress = parseServerAddress(data.serverAddress);

    if (serverAddress === null) {
        return {
            error: 'Invalid serverAddress - must be an http or https url'
        };
    }

    const accessToken = parseAccessToken(data.accessToken);

    if (accessToken === null) {
        return { error: 'Invalid accessToken' };
    }

    return { accessToken, serverAddress };
}

/**
 * Build a CSS url() value with the url quoted and escaped, so it can't
 * break out of the url() token.
 * @param src - url to embed
 * @returns CSS url() value
 */
export function cssUrl(src: string): string {
    const escaped = src.replace(
        /["\\\n\r\f]/g,
        (char) => `\\${char.charCodeAt(0).toString(16)} `
    );

    return `url("${escaped}")`;
}
