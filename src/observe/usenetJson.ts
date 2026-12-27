import type { Reading } from './rendered.js';
import { requireValid } from './transport.js';

export type JsonProfile = {
  route: string;
  cookie: string;
  fields: { label: string; path: string; minus?: string }[];
};

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Paths address object properties only. No array indexing, expressions or inherited members.
function validPath(path: unknown) {
  return typeof path === 'string' && path.length <= 160 &&
    path.split('.').length <= 8 && path.split('.').every((key) =>
      /^[a-zA-Z_][a-zA-Z0-9_-]{0,47}$/.test(key) && !['__proto__', 'prototype', 'constructor'].includes(key));
}

export function validateJsonProfile(profile: JsonProfile) {
  requireValid(isObject(profile) && Object.keys(profile).every((k) => ['route', 'cookie', 'fields'].includes(k)));
  const { route, cookie, fields } = profile;
  requireValid(typeof route === 'string' && route.length <= 160 && /^(?:\/[a-zA-Z0-9_-]+)+$/.test(route) &&
    !/logout|signout|deconnexion|delete|rotate|revoke/i.test(route));
  requireValid(typeof cookie === 'string' && /^[a-zA-Z0-9_-]{1,60}$/.test(cookie));
  requireValid(Array.isArray(fields) && fields.length > 0 && fields.length <= 20);
  const labels = new Set<string>();
  for (const field of fields) {
    requireValid(isObject(field) && Object.keys(field).every((k) => ['label', 'path', 'minus'].includes(k)));
    const { label, path, minus } = field;
    requireValid(typeof label === 'string' && label.length > 0 && label.length <= 48 && label.trim() === label &&
      !/[\x00-\x1f\x7f]/.test(label) && !labels.has(label));
    labels.add(label);
    requireValid(validPath(path) && (minus === undefined || validPath(minus)));
  }
}

export function jsonReadings(profile: JsonProfile, text: string): Reading[] {
  const data: unknown = JSON.parse(text);
  function counter(path: string) {
    let value = data;
    for (const key of path.split('.')) {
      requireValid(isObject(value) && Object.hasOwn(value, key));
      value = value[key];
    }
    requireValid(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1e9);
    return value;
  }
  return profile.fields.map(({ label, path, minus }) => ({
    label, value: String(Math.max(0, counter(path) - (minus === undefined ? 0 : counter(minus)))),
  }));
}
