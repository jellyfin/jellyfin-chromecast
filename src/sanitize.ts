import purify from 'dompurify';

// Formatting metadata providers put in overviews (NFO plots, book
// descriptions). No links, images, styles or attributes.
export const ALLOWED_TAGS: readonly string[] = [
    'b',
    'strong',
    'i',
    'em',
    'u',
    's',
    'small',
    'sub',
    'sup',
    'br',
    'p',
    'div',
    'span',
    'ul',
    'ol',
    'li',
    'blockquote',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6'
];

/**
 * Render untrusted HTML (e.g. an item overview) into an element, keeping only
 * basic formatting. Removed elements keep their text, except script, style
 * and similar, which are dropped with their content.
 * Falls back to plain text where DOMPurify can't run: there sanitize()
 * returns its input unchanged, which must never reach innerHTML.
 * @param element - element to render into
 * @param html - untrusted HTML
 */
export function setSanitizedHtml(element: Element, html: string): void {
    if (!purify.isSupported) {
        element.textContent = html;

        return;
    }

    element.innerHTML = purify.sanitize(html, {
        ALLOWED_ATTR: [],
        ALLOWED_TAGS: [...ALLOWED_TAGS]
    });
}
