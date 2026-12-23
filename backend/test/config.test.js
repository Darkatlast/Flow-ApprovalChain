import { expect, test } from 'vitest';
import { loadConfig } from '../src/config.js';

const base = {
  MONGO_URL: 'mongodb://x', MASTER_KEY: Buffer.alloc(32).toString('base64'), PUBLIC_URL: 'https://approvals.example.test',
  TSA_URL: 'http://tsa', TSA_CA_FILE: '/ca.crt', ADMIN_EMAIL: 'root@example.test', ADMIN_PASSWORD: 'a-long-unique-password',
};

test('demo mode is off unless asked for', () => expect(loadConfig(base).demoMode).toBe(false));
test('the published demo password is refused outside demo mode', () => {
  expect(() => loadConfig({ ...base, ADMIN_PASSWORD: 'Admin@123' })).toThrow(/ADMIN_PASSWORD/);
});
test('a missing or short master key stops the start', () => {
  expect(() => loadConfig({ ...base, MASTER_KEY: 'short' })).toThrow(/MASTER_KEY/);
  expect(() => loadConfig({ ...base, MASTER_KEY: undefined })).toThrow(/MASTER_KEY/);
});
test('cookies are Secure when the public URL is https', () => {
  expect(loadConfig(base).secureCookies).toBe(true);
  expect(loadConfig({ ...base, PUBLIC_URL: 'http://localhost:8088' }).secureCookies).toBe(false);
});
