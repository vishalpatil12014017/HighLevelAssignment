import { describe, expect, it } from 'vitest';
import { withHomeAsTilde } from '../src/common/paths-for-display.js';

describe('withHomeAsTilde', () => {
  it('shows the home folder as ~, everywhere in the message', () => {
    expect(withHomeAsTilde('read /Users/ana/.agent-evals/x and /Users/ana/y', '/Users/ana')).toBe(
      'read ~/.agent-evals/x and ~/y',
    );
  });

  it('leaves other text, empty values and a root home alone', () => {
    expect(withHomeAsTilde('/tmp/x', '/Users/ana')).toBe('/tmp/x');
    expect(withHomeAsTilde(null, '/Users/ana')).toBeNull();
    expect(withHomeAsTilde('/x', '/')).toBe('/x');
  });
});
