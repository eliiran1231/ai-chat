import type { ValidatorSpec } from '../interfaces/validation/ValidatorSpec';
import {
  coerceValidatorSpec,
  evaluateValidator,
  isValidatorSpec,
  normalizeValidatorSpec,
} from './MessageValidator';

describe('MessageValidator', () => {
  it('accepts values when no validator is provided', () => {
    expect(evaluateValidator('anything').isValid).toBe(true);
  });

  it('evaluates required validators using trimmed content', () => {
    expect(evaluateValidator('   ', { type: 'required' }).isValid).toBe(false);
    expect(evaluateValidator('hello', { type: 'required' }).isValid).toBe(true);
  });

  it('evaluates regex validators', () => {
    expect(
      evaluateValidator('12345', { type: 'regex', pattern: '^\\d+$' }).isValid,
    ).toBe(true);
    expect(
      evaluateValidator('12ab', { type: 'regex', pattern: '^\\d+$' }).isValid,
    ).toBe(false);
  });

  it('evaluates length validators', () => {
    expect(evaluateValidator('ab', { type: 'length', min: 3 }).isValid).toBe(false);
    expect(evaluateValidator('abcd', { type: 'length', min: 3, max: 5 }).isValid).toBe(true);
    expect(evaluateValidator('abcdef', { type: 'length', max: 5 }).isValid).toBe(false);
  });

  it('evaluates oneOf validators', () => {
    expect(
      evaluateValidator('blue', { type: 'oneOf', values: ['red', 'blue', 'green'] }).isValid,
    ).toBe(true);
    expect(
      evaluateValidator('yellow', { type: 'oneOf', values: ['red', 'blue', 'green'] }).isValid,
    ).toBe(false);
  });

  it('evaluates composed and/or validators', () => {
    expect(
      evaluateValidator('1234', {
        type: 'and',
        rules: [
          { type: 'required' },
          { type: 'regex', pattern: '^\\d+$' },
          { type: 'length', min: 4, max: 4 },
        ],
      }).isValid,
    ).toBe(true);

    expect(
      evaluateValidator('yes', {
        type: 'or',
        rules: [
          { type: 'oneOf', values: ['no'] },
          { type: 'oneOf', values: ['yes'] },
        ],
      }).isValid,
    ).toBe(true);
  });

  it('normalizes RegExp validators into JSON-safe specs', () => {
    expect(normalizeValidatorSpec(/^\d+$/i)).toEqual({
      type: 'regex',
      pattern: '^\\d+$',
      flags: 'i',
    });
  });

  it('carries attachment presence through nested rules', () => {
    const spec: ValidatorSpec = {
      type: 'and',
      rules: [
        { type: 'required' },
        {
          type: 'or',
          rules: [{ type: 'hasAttachment', value: true }, { type: 'oneOf', values: ['skip'] }],
        },
      ],
    };

    expect(evaluateValidator('caption', spec, true).isValid).toBe(true);
    expect(evaluateValidator('caption', spec).isValid).toBe(false);
    expect(evaluateValidator('skip', spec).isValid).toBe(true);
  });

  it('accepts persisted hasAttachment specs with boolean or missing values', () => {
    expect(isValidatorSpec({ type: 'hasAttachment', value: true })).toBe(true);
    expect(isValidatorSpec({ type: 'hasAttachment', value: false })).toBe(true);
    expect(isValidatorSpec({ type: 'hasAttachment' })).toBe(true);
    expect(isValidatorSpec({ type: 'hasAttachment', value: 'false' })).toBe(false);
  });

  it('rejects malformed persisted validator specs without throwing', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(
      coerceValidatorSpec({
        type: 'regex',
        pattern: '[',
      }),
    ).toBeUndefined();
    expect(warnSpy).toHaveBeenCalled();

    warnSpy.mockRestore();
  });
});
