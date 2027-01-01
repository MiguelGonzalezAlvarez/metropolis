import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatRemainingTime } from '../src/utils/timeFormat.ts';

describe('formatRemainingTime', () => {
  it('formats sub-minute durations in seconds', () => {
    assert.equal(formatRemainingTime(0), '0s');
    assert.equal(formatRemainingTime(900), '1s');
    assert.equal(formatRemainingTime(45_000), '45s');
    assert.equal(formatRemainingTime(59_000), '59s');
  });

  it('formats minute-range durations cleanly', () => {
    assert.equal(formatRemainingTime(60_000), '1m 00s');
    assert.equal(formatRemainingTime(125_000), '2m 05s');
    assert.equal(formatRemainingTime(3_599_000), '59m 59s');
  });

  it('formats multi-hour async durations in hours and minutes', () => {
    assert.equal(formatRemainingTime(3_600_000), '1h 00m');
    assert.equal(formatRemainingTime(86_400_000), '24h 00m');
    assert.equal(formatRemainingTime(86_340_000), '23h 59m');
    assert.equal(formatRemainingTime(5_400_000), '1h 30m');
  });
});
