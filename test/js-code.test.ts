// @vitest-environment jsdom

import type * as Utils from '../src/js/utils';

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {copyToClipboard} from '../src/js/utils';
// The module attaches a single global click handler on import.
import '../src/js/code';

// Mock only copyToClipboard so we can assert on the copied text and control the
// returned promise, while keeping getEventTarget/isCustom real for honest DOM
// event handling.
vi.mock('../src/js/utils', async (importOriginal) => {
    const actual = await importOriginal<typeof Utils>();
    return {
        ...actual,
        copyToClipboard: vi.fn(() => Promise.resolve()),
    };
});

const mockedCopy = vi.mocked(copyToClipboard);

interface BuildDomOptions {
    codeAttrs?: Record<string, string>;
    codeHtml: string;
    animationId?: string;
}

// Builds a DOM subtree matching the markup produced by the code plugin:
// a floating container with a <pre><code> block and copy/wrap buttons.
function buildDom({codeAttrs = {}, codeHtml, animationId = '0'}: BuildDomOptions) {
    const container = document.createElement('div');
    container.className = 'yfm-code-floating-container';

    const pre = document.createElement('pre');
    const code = document.createElement('code');
    for (const [key, value] of Object.entries(codeAttrs)) {
        code.setAttribute(key, value);
    }
    code.innerHTML = codeHtml;
    pre.appendChild(code);

    const floating = document.createElement('div');
    floating.className = 'yfm-code-floating';

    const wrapButton = document.createElement('button');
    wrapButton.className = 'yfm-code-button yfm-wrapping-button';

    const copyButton = document.createElement('button');
    copyButton.className = 'yfm-code-button yfm-clipboard-button';

    const icon = document.createElement('span');
    icon.className = 'yfm-clipboard-icon';
    icon.setAttribute('data-animation', animationId);
    copyButton.appendChild(icon);

    // Element that notifySuccess triggers via beginElement().
    const animate = document.createElement('span');
    animate.id = `visibileAnimation-${animationId}`;
    // jsdom has no SVG animation API, provide a spy.
    (animate as unknown as {beginElement: () => void}).beginElement = vi.fn();
    icon.appendChild(animate);

    floating.appendChild(wrapButton);
    floating.appendChild(copyButton);

    container.appendChild(pre);
    container.appendChild(floating);

    document.body.appendChild(container);

    return {container, code, copyButton, wrapButton, icon, animate};
}

const click = (el: Element) =>
    el.dispatchEvent(new MouseEvent('click', {bubbles: true, composed: true}));

// Let the mocked promise's .then callback (notifySuccess) run.
const flush = () => Promise.resolve();

beforeEach(() => {
    vi.useFakeTimers();
    mockedCopy.mockClear();
    mockedCopy.mockResolvedValue(undefined);
});

afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    document.body.innerHTML = '';
});

describe('js/code copy button', () => {
    it('should copy the plain text content of the code block', async () => {
        const {copyButton} = buildDom({codeHtml: 'npm install\nnpm run build'});

        click(copyButton);
        await flush();

        expect(mockedCopy).toHaveBeenCalledTimes(1);
        expect(mockedCopy).toHaveBeenCalledWith('npm install\nnpm run build');
    });

    it('should strip line-number decorations before copying', async () => {
        const {copyButton} = buildDom({
            codeHtml:
                '<span class="yfm-line-number">1</span>line one\n' +
                '<span class="yfm-line-number">2</span>line two',
        });

        click(copyButton);
        await flush();

        expect(mockedCopy).toHaveBeenCalledWith('line one\nline two');
    });

    it('should strip the prompt prefix using data-prompt', async () => {
        const {copyButton} = buildDom({
            codeAttrs: {'data-prompt': '$'},
            codeHtml: '$ npm install\nadded 1 package',
        });

        click(copyButton);
        await flush();

        // The prompt line loses its "$ " prefix; the output line stays intact.
        expect(mockedCopy).toHaveBeenCalledWith('npm install\nadded 1 package');
    });

    it('should preserve leading whitespace before an indented prompt', async () => {
        const {copyButton} = buildDom({
            codeAttrs: {'data-prompt': '$'},
            codeHtml: '  $ echo hi',
        });

        click(copyButton);
        await flush();

        // The leading indentation is preserved before trimming (only the prompt is removed).
        expect(mockedCopy).toHaveBeenCalledWith('echo hi');
    });

    it('should reduce a prompt-only line to its leading whitespace', async () => {
        const {copyButton} = buildDom({
            codeAttrs: {'data-prompt': '$'},
            codeHtml: '$ first\n$\n$ second',
        });

        click(copyButton);
        await flush();

        expect(mockedCopy).toHaveBeenCalledWith('first\n\nsecond');
    });

    it('should trim surrounding whitespace of the final text', async () => {
        const {copyButton} = buildDom({codeHtml: '\n\nnpm install\n\n'});

        click(copyButton);
        await flush();

        expect(mockedCopy).toHaveBeenCalledWith('npm install');
    });

    it('should not mutate the original code block when stripping decorations', async () => {
        const {copyButton, code} = buildDom({
            codeHtml:
                '<span class="yfm-line-number">1</span># comment\n' +
                '<span class="yfm-line-number">2</span>npm install',
        });

        click(copyButton);
        await flush();

        // The clone is stripped, not the live DOM.
        expect(code.querySelector('.yfm-line-number')).not.toBeNull();
    });

    it('should trigger the success animation after copying', async () => {
        const {copyButton, animate} = buildDom({codeHtml: 'npm install'});

        click(copyButton);
        await flush();

        expect(
            (animate as unknown as {beginElement: () => void}).beginElement,
        ).toHaveBeenCalledTimes(1);
    });
});

describe('js/code wrap button', () => {
    it('should toggle the "wrap" class on the code element', () => {
        const {wrapButton, code} = buildDom({codeHtml: 'line'});

        click(wrapButton);
        expect(code.classList.contains('wrap')).toBe(true);

        click(wrapButton);
        expect(code.classList.contains('wrap')).toBe(false);
    });
});

describe('js/code event guards', () => {
    it('should ignore clicks that are not on a copy or wrap button', async () => {
        const {code} = buildDom({codeHtml: 'npm install'});

        click(code);
        await flush();

        expect(mockedCopy).not.toHaveBeenCalled();
    });

    it('should ignore custom events without a matchable target', async () => {
        // isCustom() returns true when the target has no matches() method.
        document.dispatchEvent(new Event('click'));
        await flush();

        expect(mockedCopy).not.toHaveBeenCalled();
    });
});
