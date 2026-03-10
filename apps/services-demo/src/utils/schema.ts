import { z } from 'zod';

function parseJsonString(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return value;
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

export const jsonValue = z.preprocess(parseJsonString, z.unknown());

export function jsonSchema<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess(parseJsonString, schema);
}

export const booleanish = z.preprocess((value) => {
  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(normalized)) {
      return true;
    }
    if (['false', '0', 'no', 'off', ''].includes(normalized)) {
      return false;
    }
  }

  return value;
}, z.boolean());

export const optionalBooleanish = booleanish.optional();

export function numberish(min?: number, max?: number) {
  let inner = z.number();

  if (typeof min === 'number') {
    inner = inner.min(min);
  }

  if (typeof max === 'number') {
    inner = inner.max(max);
  }

  return z.preprocess((value) => {
    if (typeof value === 'number') {
      return value;
    }

    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed) {
        return undefined;
      }
      const parsed = Number(trimmed);
      return Number.isNaN(parsed) ? value : parsed;
    }

    return value;
  }, inner);
}

export const optionalStringArray = z.preprocess((value) => {
  if (Array.isArray(value)) {
    return value;
  }

  if (typeof value === 'string') {
    const parsed = parseJsonString(value);
    if (Array.isArray(parsed)) {
      return parsed;
    }
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  return value;
}, z.array(z.string()).optional());

export const recordOfStrings = jsonSchema(z.record(z.string(), z.string()));
