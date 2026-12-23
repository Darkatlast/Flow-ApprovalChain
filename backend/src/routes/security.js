import { Router } from 'express';
import { z } from 'zod';
import { checkId, requireUser, text } from '../http.js';
import { publicAlert } from '../services/risk.js';
import { actorOf } from '../services/users.js';

export function securityRoutes({ risk, ...services }) {
  const router = Router();
  router.use(requireUser(services, ['admin']));
  router.param('id', checkId);

  router.get('/overview', async (_req, res) => {
    const integrity = await services.db.main.collection('meta').findOne({ _id: 'integrity' });
    res.json({ ...(await risk.overview()), integrity });
  });

  router.post('/alerts/:id/review', async (req, res) => {
    const review = z.object({ outcome: z.enum(['cleared', 'confirmed']), note: text(500) }).parse(req.body);
    res.json(publicAlert(await risk.review(req.params.id, review, req.user, req.ip)));
  });
  return router;
}

const PAGE = 50;
const Search = z.object({ before: z.coerce.number().int().positive().optional(), q: z.string().trim().max(100).optional() });

export function auditRoutes({ audit, db, ...services }) {
  const router = Router();
  router.use(requireUser(services, ['admin']));

  router.get('/', async (req, res) => {
    const { before, q } = Search.parse(req.query);
    const filter = before ? { seq: { $lt: before } } : {};
    if (q) {
      const pattern = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
      filter.$or = [{ action: pattern }, { 'actor.name': pattern }, { 'actor.email': pattern }, { 'details.ref': pattern }, { ip: pattern }];
    }
    const events = await db.audit.collection('events').find(filter).sort({ seq: -1 }).limit(PAGE + 1).project({ _id: 0 }).toArray();
    const seals = await db.audit.collection('seals').find().sort({ seq: -1 }).limit(500).project({ _id: 0, seq: 1, tsTime: 1, reason: 1 }).toArray();
    res.json({ events: events.slice(0, PAGE), more: events.length > PAGE, seals });
  });

  router.post('/verify', async (req, res) => {
    const result = await audit.verify();
    await db.main.collection('meta').updateOne({ _id: 'integrity' }, { $set: result }, { upsert: true });
    await audit.append({
      actor: actorOf(req.user), action: result.ok ? 'audit.verified' : 'audit.verification_failed', ip: req.ip,
      details: { events: result.events, seals: result.seals, brokenAt: result.brokenAt },
    });
    res.json(result);
  });
  return router;
}
