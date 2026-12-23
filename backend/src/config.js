const DEMO_ADMIN = { email: 'admin@gmail.com', password: 'Admin@123' };

const flag = (value, fallback) => (value === undefined || value === '' ? fallback : value === 'true');

/** Read and check settings once, at start. A bad setting stops the process instead of weakening it. */
export function loadConfig(env = process.env) {
  const need = (name) => {
    if (!env[name]) throw new Error(`${name} is not set`);
    return env[name];
  };
  const masterKey = Buffer.from(need('MASTER_KEY'), 'base64');
  if (masterKey.length !== 32) throw new Error('MASTER_KEY must be 32 bytes, base64 encoded (openssl rand -base64 32)');

  const demoMode = flag(env.DEMO_MODE, false);
  const admin = demoMode ? DEMO_ADMIN : { email: need('ADMIN_EMAIL').toLowerCase(), password: need('ADMIN_PASSWORD') };
  if (!demoMode && (admin.password === DEMO_ADMIN.password || admin.password.length < 12)) {
    throw new Error('ADMIN_PASSWORD must be at least 12 characters and not the demo password');
  }

  const publicUrl = new URL(need('PUBLIC_URL')).origin;
  return {
    port: Number(env.PORT ?? 3000),
    mongoUrl: need('MONGO_URL'),
    masterKey,
    publicUrl,
    rpId: new URL(publicUrl).hostname,
    secureCookies: publicUrl.startsWith('https:'),
    tsa: { url: need('TSA_URL'), caFile: need('TSA_CA_FILE') },
    demoMode,
    admin,
    currency: env.CURRENCY || 'USD',
    timezone: env.TIMEZONE || 'UTC',
    rateLimit: flag(env.RATE_LIMIT, true),
    auditLogFile: env.AUDIT_LOG_FILE || null,
    silent: env.LOG_LEVEL === 'silent',
    oidc: env.OIDC_ISSUER
      ? {
          issuer: env.OIDC_ISSUER, clientId: need('OIDC_CLIENT_ID'), clientSecret: need('OIDC_CLIENT_SECRET'),
          label: env.OIDC_LABEL || 'single sign-on', allowInsecure: flag(env.OIDC_ALLOW_INSECURE, false),
        }
      : null,
  };
}
