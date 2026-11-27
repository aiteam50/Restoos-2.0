import { describe, it, expect } from 'vitest';
import fs from 'fs';
import { parseConfig, ConfigError } from '@/lib/config';

const text = fs.readFileSync('config.yaml', 'utf8');

describe('parseConfig', () => {
  it('loads the shipped config.yaml', () => {
    const c = parseConfig(text);
    expect(c.billing.tax_percent).toBe(5);
    expect(c.validation.max_stock_variance).toBe(0.05);
  });
  it('names the bad setting when a value is out of range', () => {
    expect(() => parseConfig(text.replace('tax_percent: 5', 'tax_percent: 90'))).toThrow(/billing.tax_percent = 90/);
  });
  it('rejects a missing section', () => {
    expect(() => parseConfig('project: {name: x}')).toThrow(ConfigError);
  });
});
