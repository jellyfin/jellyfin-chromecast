// @vitest-environment jsdom
import { describe, test, expect, vi } from 'vitest';
import purify from 'dompurify';
import { setSanitizedHtml } from '../sanitize';

// On engines DOMPurify can't support, sanitize() returns its input unchanged.
// Model that, so the test fails if the fallback is ever removed.
vi.mock('dompurify', () => ({
    default: {
        isSupported: false,
        sanitize: vi.fn((html: string) => html)
    }
}));

describe('setSanitizedHtml without DOMPurify support', () => {
    test('renders the markup as inert text', () => {
        const html = '<img src=x onerror=alert(1)><b>t</b>';
        const element = document.createElement('div');

        setSanitizedHtml(element, html);

        expect(element.children).toHaveLength(0);
        expect(element.textContent).toBe(html);
        expect(purify.sanitize).not.toHaveBeenCalled();
    });

    test('replaces previous content', () => {
        const element = document.createElement('div');

        element.innerHTML = '<p>old</p>';
        setSanitizedHtml(element, 'new');

        expect(element.innerHTML).toBe('new');
    });
});
