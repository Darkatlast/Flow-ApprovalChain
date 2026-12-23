import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import multer from 'multer';
import { ZodError } from 'zod';
import { AppError } from './errors.js';
import { TsaUnavailable } from './lib/tsa.js';
import { accountRoutes } from './routes/account.js';
import { authRoutes } from './routes/auth.js';
import { delegationRoutes } from './routes/delegations.js';
import { demoRoutes } from './routes/demo.js';
import { oidcRoutes } from './routes/oidc.js';
import { policyRoutes } from './routes/policies.js';
import { requestRoutes } from './routes/requests.js';
import { auditRoutes, securityRoutes } from './routes/security.js';
import { userRoutes } from './routes/users.js';

const SAFE_METHODS = ['GET', 'HEAD'];

export function createApp(services) {
  const { config, db } = services;
  const app = express();
  app.set('trust proxy', 1); // exactly one proxy, Caddy, sits in front of us
  app.set('query parser', 'simple');
  app.use(helmet());

  const limit = (max) => rateLimit({
    windowMs: 60_000, limit: max, skip: () => !config.rateLimit, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: { code: 'rate_limited', message: 'Too many requests. Wait a minute and try again.' } },
  });

  app.get('/api/health', async (_req, res) => {
    await db.ping();
    res.json({ ok: true });
  });

  app.use('/api', limit(600));
  app.use('/api/auth/login', limit(20));
  app.use('/api/verify', limit(60));

  // A cross-site form cannot add this header, and a cross-site script would need a CORS approval we never give.
  app.use('/api', (req, _res, next) => {
    if (!SAFE_METHODS.includes(req.method) && req.get('x-approvalchain') !== '1') {
      throw new AppError(403, 'csrf', 'This request did not come from the application.');
    }
    next();
  });
  app.use('/api', (_req, res, next) => { res.set('cache-control', 'no-store'); next(); });
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/config', (_req, res) => res.json({
    demoMode: config.demoMode, currency: config.currency, sso: config.oidc && { label: config.oidc.label },
  }));
  app.use('/api/auth', authRoutes(services));
  if (config.oidc) app.use('/api/auth/oidc', oidcRoutes(services));
  if (config.demoMode) app.use('/api/demo', demoRoutes(services));
  app.use('/api/account', accountRoutes(services));
  app.use('/api/users', userRoutes(services));
  app.use('/api/policies', policyRoutes(services));
  app.use('/api/delegations', delegationRoutes(services));
  app.use('/api/requests', requestRoutes(services));
  app.use('/api/security', securityRoutes(services));
  app.use('/api/audit', auditRoutes(services));
  app.get('/api/verify/:publicId', async (req, res) => res.json(await services.evidence.publicView(req.params.publicId)));

  app.use((_req, _res, next) => next(new AppError(404, 'not_found', 'Not found.')));

  app.use((error, _req, res, _next) => {
    const send = (status, code, message) => res.status(status).json({ error: { code, message } });
    if (error instanceof AppError) return send(error.status, error.code, error.message);
    if (error instanceof ZodError) {
      const [issue] = error.issues;
      return send(400, 'invalid_input', `${issue.path.join('.') || 'Input'}: ${issue.message}`);
    }
    if (error instanceof TsaUnavailable) {
      console.error(JSON.stringify({ level: 'error', message: error.message, cause: String(error.cause) }));
      return send(503, 'timestamp_unavailable', 'The timestamp service is not responding, so nothing was signed. Try again shortly.');
    }
    if (error instanceof multer.MulterError) {
      return error.code === 'LIMIT_FILE_SIZE' ? send(413, 'too_large', 'The document is larger than 10 MB.') : send(400, 'invalid_upload', 'The upload was not readable.');
    }
    if (error.status >= 400 && error.status < 500) return send(error.status, 'bad_request', 'The request was not readable.');
    console.error(JSON.stringify({ level: 'error', message: error.message, stack: error.stack }));
    return send(500, 'internal', 'Something went wrong on our side.');
  });
  return app;
}
