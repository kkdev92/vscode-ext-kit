import { expect, it } from 'vitest';
import { createResourceScope } from '../../../src/foundation/resources/resource-scope.js';
import { createRegistrationScope } from '../../../src/foundation/resources/registration-scope.js';

for (const kind of ['self', 'ancestor']) {
  it('refuses ' + kind + ' as a resource child', async () => {
    const root = createResourceScope('test', { signal: new AbortController().signal });
    const child = root.detachedChild('child');
    root.attach(child);
    expect(() => (kind === 'self' ? root : child).attach(root)).toThrow(/ancestor|itself/);
    expect(root.inspect().children).toHaveLength(1);
    await root.dispose();
  });
  it('refuses ' + kind + ' as a registration child', () => {
    const root = createRegistrationScope('test');
    const child = root.detachedChild('child');
    root.attach(child);
    expect(() => (kind === 'self' ? root : child).attach(root)).toThrow(/ancestor|itself/);
    expect(root.inspect().children).toHaveLength(1);
    root.dispose();
  });
}
