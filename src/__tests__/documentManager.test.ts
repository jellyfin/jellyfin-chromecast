// @vitest-environment jsdom
import { describe, beforeAll, beforeEach, test, expect, vi } from 'vitest';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client';
import { createCastStub } from './castMock';

vi.mock('../components/playbackManager', () => ({ PlaybackManager: {} }));
vi.mock('../components/codecSupportHelper', () => ({
    hasVideoSupport: (): boolean => true
}));

let DocumentManager: typeof import('../components/documentManager').DocumentManager;

// The item detail setters are private; this is the view the tests use.
interface DetailSetters {
    setMiscInfo(item: BaseItemDto): void;
    setDisplayName(item: BaseItemDto): void;
    setGenres(name: string | null): void;
    setOverview(name: string | null): void;
}

/**
 * The private item detail setters, still bound to DocumentManager when
 * called as methods.
 * @returns setters
 */
const details = (): DetailSetters =>
    DocumentManager as unknown as DetailSetters;

const XSS = '<img src=x onerror=alert(1)>';

beforeAll(async () => {
    vi.stubGlobal('cast', createCastStub());
    ({ DocumentManager } = await import('../components/documentManager'));
});

beforeEach(() => {
    document.body.innerHTML = `
        <div id="waiting-container-backdrop"></div>
        <div id="waiting-description"></div>
        <div class="detailLogo"></div>
        <p><span class="displayName"></span><span id="miscInfo"></span></p>
        <p class="genres"></p>
        <p class="overview"></p>`;
});

/**
 * Find an element the test fixture is known to contain.
 * @param selector - css selector
 * @returns element
 */
const $ = (selector: string): HTMLElement => {
    const element = document.querySelector<HTMLElement>(selector);

    if (!element) {
        throw new Error(`missing fixture element ${selector}`);
    }

    return element;
};

describe('item details', () => {
    test('misc info renders one span per entry and replaces old entries', () => {
        details().setMiscInfo({ OfficialRating: 'PG', ProductionYear: 1999 });
        details().setMiscInfo({
            OfficialRating: `<b>R</b>${XSS}`,
            ProductionYear: 2001,
            RunTimeTicks: 600000000 * 90
        });

        const misc = $('#miscInfo');

        expect(
            Array.from(misc.children, (child) => child.tagName)
        ).toStrictEqual(['SPAN', 'SPAN', 'SPAN']);
        expect(
            Array.from(misc.children, (child) => child.textContent)
        ).toStrictEqual(['2001', '90min', `<b>R</b>${XSS}`]);
        expect(misc.querySelector('b, img')).toBeNull();
        expect(misc.innerHTML).not.toContain('&nbsp;');
    });

    test('display name is rendered as text', () => {
        details().setDisplayName({ Name: `Movie ${XSS}` });

        expect($('.displayName').textContent).toBe(`Movie ${XSS}`);
        expect($('.displayName').children).toHaveLength(0);
    });

    test('genres are rendered as text and cleared by null', () => {
        details().setGenres(`Drama ${XSS}`);

        expect($('.genres').textContent).toBe(`Drama ${XSS}`);
        expect($('.genres').children).toHaveLength(0);

        details().setGenres(null);

        expect($('.genres').textContent).toBe('');
    });

    test('overview keeps formatting, strips scripts and is replaced', () => {
        details().setOverview(`<p>Old <i>plot</i></p>${XSS}`);

        expect($('.overview').querySelector('i')?.textContent).toBe('plot');
        expect($('.overview').querySelector('img')).toBeNull();

        details().setOverview('New plot');

        expect($('.overview').innerHTML).toBe('New plot');

        details().setOverview(null);

        expect($('.overview').innerHTML).toBe('');
    });
});

describe('waiting screen', () => {
    test('item name is rendered as text', async () => {
        await DocumentManager.setWaitingBackdrop(null, { Name: XSS });

        expect($('#waiting-description').textContent).toBe(XSS);
        expect($('#waiting-description').children).toHaveLength(0);
    });

    test('backdrop urls cannot break out of url()', async () => {
        await DocumentManager.setWaitingBackdrop(
            'http://srv/a.jpg");background-color:red;x:url("y',
            null
        );

        const style = $('#waiting-container-backdrop').style;

        expect(style.backgroundImage).toContain('http://srv/a.jpg');
        expect(style.backgroundColor).toBe('');
    });

    test('logo url is applied through cssUrl', () => {
        DocumentManager.setLogo('http://srv/logo.png');

        expect($('.detailLogo').style.backgroundImage).toBe(
            'url("http://srv/logo.png")'
        );

        DocumentManager.setLogo(null);

        expect($('.detailLogo').style.backgroundImage).toBe('');
    });
});
