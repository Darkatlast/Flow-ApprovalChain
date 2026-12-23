import { Router } from 'express';
import { z } from 'zod';
import { checkId, objectId, requireUser, text } from '../http.js';
import { publicDelegation } from '../services/delegations.js';
import { APPROVER_ROLES } from '../services/users.js';

const Delegation = z.object({ toId: objectId, startsAt: z.coerce.date(), endsAt: z.coerce.date(), reason: text(200) });

export function delegationRoutes(services) {
  const { delegations, users } = services;
  const router = Router();
  router.param('id', checkId);

  router.get('/', requireUser(services), async (req, res) => {
    res.json({ delegations: (await delegations.listFor(req.user)).map((d) => publicDelegation(d)) });
  });

  router.get('/candidates', requireUser(services, APPROVER_ROLES), async (req, res) => {
    const people = await users.list({ active: true, role: { $in: APPROVER_ROLES }, _id: { $ne: req.user._id } });
    res.json({ people: people.map((p) => ({ id: String(p._id), name: p.name, role: p.role, department: p.department })) });
  });

  router.post('/', requireUser(services, APPROVER_ROLES), async (req, res) => {
    res.status(201).json(publicDelegation(await delegations.create(req.user, Delegation.parse(req.body), req.ip)));
  });

  router.delete('/:id', requireUser(services, [...APPROVER_ROLES, 'admin']), async (req, res) => {
    await delegations.revoke(req.params.id, req.user, req.ip);
    res.json({ ok: true });
  });
  return router;
}
