// @vitest-environment jsdom
// These run DOMPurify on jsdom, which DOMPurify itself is tested against.
// They prove the allowlist and configuration, not how a particular Cast
// firmware's Chromium parses HTML; parser-differential (mXSS) behaviour and
// isSupported on real devices still need a device or Chromium smoke test.
import { describe, test, expect } from 'vitest';
import { ALLOWED_TAGS, setSanitizedHtml } from '../sanitize';

const render = (html: string): HTMLDivElement => {
    const element = document.createElement('div');

    setSanitizedHtml(element, html);

    return element;
};

const allowed = new Set(ALLOWED_TAGS.map((tag) => tag.toUpperCase()));

/**
 * Assert that only allowlisted elements without attributes were rendered.
 * @param element - container to check
 */
const expectOnlyAllowedMarkup = (element: HTMLElement): void => {
    for (const node of Array.from(element.querySelectorAll('*'))) {
        expect(allowed).toContain(node.tagName);
        expect(node.attributes).toHaveLength(0);
    }
};

describe('setSanitizedHtml', () => {
    test('keeps basic formatting', () => {
        const element = render('<p>A <i>b</i><br>c &amp; d</p>');

        expect(
            Array.from(element.querySelectorAll('*'), (node) => node.tagName)
        ).toStrictEqual(['P', 'I', 'BR']);
        expect(element.textContent).toBe('A bc & d');
    });

    test('keeps list structure', () => {
        const element = render('<ul><li>Hardcover</li><li>Signed</li></ul>');

        expect(
            Array.from(element.querySelectorAll('li'), (li) => li.textContent)
        ).toStrictEqual(['Hardcover', 'Signed']);
    });

    test('drops all attributes', () => {
        const element = render(
            '<p class="x" style="color:red" onclick="alert(1)">t</p>'
        );

        expectOnlyAllowedMarkup(element);
        expect(element.textContent).toBe('t');
    });

    test('replaces previous content', () => {
        const element = render('<p>old</p>');

        setSanitizedHtml(element, 'new');

        expect(element.textContent).toBe('new');
    });

    test.each([
        ['img onerror', '<img src=x onerror="alert(1)">', ''],
        ['script', '<script>alert(1)</script>', ''],
        ['uppercase script', '<SCRIPT>alert(1)</SCRIPT>', ''],
        ['script in svg', '<svg><script>alert(1)</script></svg>', ''],
        ['style in svg', '<svg><style>*{color:red}</style></svg>', ''],
        ['iframe', '<iframe src="javascript:alert(1)"></iframe>', ''],
        ['javascript: link', '<a href="javascript:alert(1)">x</a>', 'x'],
        ['template', '<template><img src=x onerror=1></template>', ''],
        [
            'mXSS via math/mglyph/style',
            '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=alert(1)&gt;">',
            null
        ],
        [
            'mXSS via noscript',
            '<noscript><p title="</noscript><img src=x onerror=alert(1)>">',
            null
        ],
        [
            'mXSS via form/math namespace confusion',
            '<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>',
            null
        ]
    ])('neutralises %s', (_name, html, text) => {
        const element = render(html);

        expectOnlyAllowedMarkup(element);

        // Re-parsing the output must not produce anything new (mXSS).
        expectOnlyAllowedMarkup(render(element.innerHTML));

        if (text !== null) {
            expect(element.textContent).toBe(text);
        }
    });

    test('keeps the text of removed elements', () => {
        const element = render(
            '<a href="https://x">link</a> <font><p>in font</p></font>'
        );

        expectOnlyAllowedMarkup(element);
        expect(element.textContent).toBe('link in font');
        expect(element.querySelector('p')).not.toBeNull();
    });

    test('keeps allowed tags nested in removed ones and vice versa', () => {
        const element = render(
            '<p>a <span><img src=x><b>bold</b></span> <i><iframe></iframe>c</i></p>'
        );

        expectOnlyAllowedMarkup(element);
        expect(element.querySelector('b')?.textContent).toBe('bold');
        expect(element.textContent).toBe('a bold c');
    });

    test('drops script and style content after text', () => {
        expect(
            render('Foo<style>p{color:red}</style><script>bad()</script>bar')
                .textContent
        ).toBe('Foobar');
    });

    test('keeps literal < in plain text', () => {
        expect(render('a < b and 3 <4').textContent).toBe('a < b and 3 <4');
    });

    test('renders plain text unchanged', () => {
        expect(render('Just a plot.').textContent).toBe('Just a plot.');
    });
});
