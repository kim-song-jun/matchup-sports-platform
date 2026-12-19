import { withPushOpenId } from './push-open-link';

describe('withPushOpenId', () => {
  it('adds nid to a plain path', () => {
    expect(withPushOpenId('/teams/t-1', 'n-1')).toBe('/teams/t-1?nid=n-1');
  });

  it('joins an existing query with & and keeps the hash last', () => {
    expect(withPushOpenId('/matches/m-1?tab=info#roster', 'n-1')).toBe('/matches/m-1?tab=info&nid=n-1#roster');
  });

  it('replaces an nid already on the link instead of adding a second one', () => {
    expect(withPushOpenId('/chat/1?nid=old&tab=a', 'n-1')).toBe('/chat/1?nid=n-1&tab=a');
  });

  it('leaves a backslash route alone, as the clients refuse it', () => {
    expect(withPushOpenId('/\\evil.example/x', 'n-1')).toBe('/\\evil.example/x');
  });

  it('leaves a path that a browser resolves to another origin alone', () => {
    expect(withPushOpenId('/\n/attacker.example/x', 'n-1')).toBe('/\n/attacker.example/x');
    expect(withPushOpenId('/\t/attacker.example/x', 'n-1')).toBe('/\t/attacker.example/x');
    expect(withPushOpenId('/..//attacker.example/x', 'n-1')).toBe('/..//attacker.example/x');
  });

  it('leaves the link alone when there is no notification row behind the push', () => {
    expect(withPushOpenId('/chat/r-1', undefined)).toBe('/chat/r-1');
  });

  it('never puts the id on a link to another origin', () => {
    expect(withPushOpenId('https://example.com/x', 'n-1')).toBe('https://example.com/x');
    expect(withPushOpenId('//example.com/x', 'n-1')).toBe('//example.com/x');
  });

  it('does not invent a link when the push had none', () => {
    expect(withPushOpenId(undefined, 'n-1')).toBeUndefined();
  });
});
