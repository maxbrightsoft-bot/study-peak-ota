import { bumpSessionEpoch, getSessionEpoch } from '../sessionEpoch';

describe('sessionEpoch', () => {
  it('starts at 0, and bumpSessionEpoch increments and returns the new value', () => {
    expect(getSessionEpoch()).toBe(0);
    expect(bumpSessionEpoch()).toBe(1);
    expect(getSessionEpoch()).toBe(1);
  });
});
