import { AndValidatorSpec } from "../interfaces/validation/AndValidatorSpec";
import { HasAttachmentValidatorSpec } from "../interfaces/validation/HasAttachmentValidatorSpec";
import { LengthValidatorSpec } from "../interfaces/validation/LengthValidatorSpec";
import { OneOfValidatorSpec } from "../interfaces/validation/OneOfValidatorSpec";
import { OrValidatorSpec } from "../interfaces/validation/OrValidatorSpec";
import { RegexValidatorSpec } from "../interfaces/validation/RegexValidatorSpec";
import { RequiredValidatorSpec } from "../interfaces/validation/RequiredValidatorSpec";
import { ValidationResult } from "../interfaces/validation/ValidationResult";
import { ValidatorSpec } from "../interfaces/validation/ValidatorSpec";

type UnknownRecord = Record<string, unknown>;
type ValidatorType = ValidatorSpec['type'];

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null;
}

function hasOwnKey<TObj extends object>(obj: TObj, key: PropertyKey): key is keyof TObj {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidRegex(pattern: string, flags?: string): boolean {
  try {
    void new RegExp(pattern, flags);
    return true;
  } catch {
    return false;
  }
}

function isValidLogicalRules(record: UnknownRecord): boolean {
  const rules = record['rules'];
  return Array.isArray(rules) && rules.length > 0 && rules.every((rule) => isValidatorSpec(rule));
}

const isValidatorSpecByType: Record<ValidatorType, (record: UnknownRecord) => boolean> = {
  required: () => true,
  regex: (record) => {
    const pattern = record['pattern'];
    const flags = record['flags'];
    return (
      typeof pattern === 'string' &&
      (flags === undefined || typeof flags === 'string') &&
      isValidRegex(pattern, flags)
    );
  },
  length: (record) => {
    const min = record['min'];
    const max = record['max'];
    const hasMin = min !== undefined;
    const hasMax = max !== undefined;
    if (!hasMin && !hasMax) {
      return false;
    }

    if ((hasMin && !isFiniteNumber(min)) || (hasMax && !isFiniteNumber(max))) {
      return false;
    }

    return min === undefined || max === undefined || min <= max;
  },
  oneOf: (record) => {
    const allowedValues = record['values'];
    return Array.isArray(allowedValues) && allowedValues.every((item) => typeof item === 'string');
  },
  hasAttachment: (record) => record['value'] === undefined || typeof record['value'] === 'boolean',
  and: isValidLogicalRules,
  or: isValidLogicalRules,
};

const evaluateValidatorByType = {
  required: (inputValue: string, _specValue: RequiredValidatorSpec): ValidationResult => ({
    isValid: inputValue.trim().length > 0,
  }),
  regex: (inputValue: string, specValue: RegexValidatorSpec): ValidationResult => ({
    isValid: new RegExp(specValue.pattern, specValue.flags).test(inputValue),
  }),
  length: (inputValue: string, specValue: LengthValidatorSpec): ValidationResult => {
    const valueLength = inputValue.length;
    const meetsMinimum = specValue.min === undefined || valueLength >= specValue.min;
    const meetsMaximum = specValue.max === undefined || valueLength <= specValue.max;
    return { isValid: meetsMinimum && meetsMaximum };
  },
  oneOf: (inputValue: string, specValue: OneOfValidatorSpec): ValidationResult => ({
    isValid: specValue.values.includes(inputValue),
  }),
  hasAttachment: (
    _inputValue: string,
    specValue: HasAttachmentValidatorSpec,
    hasAttachment: boolean,
  ): ValidationResult => ({
    isValid: specValue.value === undefined || specValue.value === hasAttachment,
  }),
  and: (inputValue: string, specValue: AndValidatorSpec, hasAttachment: boolean): ValidationResult => ({
    isValid: specValue.rules.every((rule) => evaluateValidator(inputValue, rule, hasAttachment).isValid),
  }),
  or: (inputValue: string, specValue: OrValidatorSpec, hasAttachment: boolean): ValidationResult => ({
    isValid: specValue.rules.some((rule) => evaluateValidator(inputValue, rule, hasAttachment).isValid),
  }),
} satisfies {
  [K in ValidatorSpec['type']]: (
    inputValue: string,
    specValue: Extract<ValidatorSpec, { type: K }>,
    hasAttachment: boolean,
  ) => ValidationResult;
};

export function normalizeValidatorSpec(validator: RegExp | ValidatorSpec): ValidatorSpec {
  if (validator instanceof RegExp) {
    return {
      type: 'regex',
      pattern: validator.source,
      flags: validator.flags,
    };
  }

  return validator;
}

export function isValidatorSpec(value: unknown): value is ValidatorSpec {
  if (!isRecord(value) || typeof value['type'] !== 'string') {
    return false;
  }

  const type = value['type'];

  if (!hasOwnKey(isValidatorSpecByType, type)) {
    return false;
  }

  return isValidatorSpecByType[type](value);
}

export function coerceValidatorSpec(value: unknown): ValidatorSpec | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (isValidatorSpec(value)) {
    return value;
  }

  console.warn('Unknown validator spec encountered. Ignoring persisted validator.', value);
  return undefined;
}

export function evaluateValidator(
  value: string,
  validatorSpec?: ValidatorSpec,
  hasAttachment = false,
): ValidationResult {
  if (!validatorSpec) {
    return { isValid: true };
  }

  const evaluator = evaluateValidatorByType[validatorSpec.type] as (
    inputValue: string,
    specValue: typeof validatorSpec,
    hasAttachment: boolean,
  ) => ValidationResult;

  return evaluator(value, validatorSpec, hasAttachment);
}

export function validateValue(
  value: string,
  validatorSpec?: ValidatorSpec,
  hasAttachment = false,
): boolean {
  return evaluateValidator(value, validatorSpec, hasAttachment).isValid;
}
