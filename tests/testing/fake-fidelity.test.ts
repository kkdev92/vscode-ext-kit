/**
 * Where the port fakes have to behave as VS Code does for a test built on them
 * to mean anything: the cases below are ones where a fake that is merely
 * convenient lets code pass that fails in a real window.
 *
 * Each case names the platform behaviour it follows. What the fakes leave out
 * on purpose is stated in their own module comments and is not asserted here.
 */
import { describe, expect, it, vi } from 'vitest';

import type { WebviewViewSurface } from '../../src/foundation/platform/ports.js';
import { createFakeWebviews } from '../../src/testing/fakes/fake-webview.js';
import { createMockMemento } from '../../src/testing/mock/vscode-mock.js';

describe("the vscode mock's memento", () => {
  it('keeps an object as its JSON round trip, as VS Code does', async () => {
    const memento = createMockMemento(vi);
    const value = { names: ['a'], at: new Date(0) };

    await memento.update('key', value);
    value.names.push('b');

    expect(memento.get('key')).toEqual({ names: ['a'], at: '1970-01-01T00:00:00.000Z' });
  });
});

describe('the fake webviews', () => {
  it('report a message posted to a closed panel as not delivered, and record none', async () => {
    const webviews = createFakeWebviews();
    const surface = webviews.createPanel({ viewType: 'sample.panel', title: 'Sample' });
    await surface.postMessage('while open');

    surface.dispose();

    await expect(surface.postMessage('after close')).resolves.toBe(false);
    expect(webviews.panels[0]?.posted).toEqual(['while open']);
  });

  it('refuse HTML for a closed panel, as the platform does', () => {
    const webviews = createFakeWebviews();
    const surface = webviews.createPanel({ viewType: 'sample.panel', title: 'Sample' });
    surface.setHtml('<p>open</p>');

    webviews.panels[0]?._close();

    expect(() => {
      surface.setHtml('<p>late</p>');
    }).toThrow('Webview is disposed');
    expect(webviews.panels[0]?.html).toBe('<p>open</p>');
  });

  it('deliver nothing from a closed panel', () => {
    const webviews = createFakeWebviews();
    const surface = webviews.createPanel({ viewType: 'sample.panel', title: 'Sample' });
    const received: unknown[] = [];
    surface.onDidReceiveMessage((message) => {
      received.push(message);
    });

    webviews.panels[0]?._receive('while open');
    webviews.panels[0]?._close();
    webviews.panels[0]?._receive('after close');

    expect(received).toEqual(['while open']);
  });

  it('report a message posted to a hidden view as not delivered, and deliver to the next one', async () => {
    const webviews = createFakeWebviews();
    const surfaces: WebviewViewSurface[] = [];
    webviews.registerViewProvider(
      'sample.view',
      (surface) => {
        surfaces.push(surface);
      },
      {}
    );
    const view = webviews.views[0];
    await view?._reveal();
    await surfaces[0]?.postMessage('first');

    view?._hide();

    await expect(surfaces[0]?.postMessage('to the hidden one')).resolves.toBe(false);
    expect(() => surfaces[0]?.setHtml('<p>late</p>')).toThrow('Webview is disposed');

    await view?._reveal();
    await expect(surfaces[1]?.postMessage('second')).resolves.toBe(true);
    expect(view?.posted).toEqual(['first', 'second']);
  });

  it('hand back the panel a restorer was given, not the last one opened', async () => {
    const webviews = createFakeWebviews();
    webviews.registerPanelSerializer('sample.panel', (surface) => {
      surface.setHtml('<p>restored</p>');
      // Restoring opens a second panel beside it.
      webviews.createPanel({ viewType: 'sample.other', title: 'Other' });
    });

    const restored = await webviews.serializers[0]?._restore({});

    expect(restored?.request.viewType).toBe('sample.panel');
    expect(restored?.html).toBe('<p>restored</p>');
  });
});
