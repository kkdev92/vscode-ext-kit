import { describe, expect, it, vi } from 'vitest';

import { createVSCodeLogChannelCapability } from '../../../src/vscode/capabilities/log-channel.js';

/**
 * `LogOutputChannel.show` has two forms: the focus as the only argument, and a
 * deprecated one with a column before it. A focus handed over in the wrong
 * place is not an error, it is ignored, so the call itself is pinned here.
 */
describe('the VS Code log channel adapter', () => {
  it('opens the channel it was given, and leaves the focus when asked', () => {
    const show = vi.fn();
    const channel = createVSCodeLogChannelCapability({ show });

    channel.show();
    channel.show({});
    channel.show({ preserveFocus: false });
    channel.show({ preserveFocus: true });

    expect(show.mock.calls).toEqual([[undefined], [undefined], [false], [true]]);
  });
});
