import { Router } from 'express';
import { z } from 'zod';
import { checkId, requireUser, text } from '../http.js';
import { publicPolicy } from '../services/policies.js';
import { APPROVER_ROLES } from '../services/users.js';
import { CATEGORIES, amount } from './requests.js';

const limit = z.number().min(0).max(1e12).nullable();
const Policy = z.object({
  name: text(80),
  description: z.string().trim().max(300).optional(),
  priority: z.number().int().min(0).max(1000),
  active: z.boolean(),
  conditions: z.object({
    categories: z.array(z.enum(CATEGORIES)), departments: z.array(text(60)).max(50), minAmount: limit, maxAmount: limit,
  }).refine((c) => c.minAmount === null || c.maxAmount === null || c.minAmount < c.maxAmount, 'the lower amount must be below the upper amount'),
  steps: z.array(z.object({ role: z.enum(APPROVER_ROLES), label: text(60), sameDepartment: z.boolean() })).min(1).max(6),
});

export function policyRoutes(services) {
  const { policies } = services;
  const router = Router();
  const admin = requireUser(services, ['admin']);
  router.param('id', checkId);

  router.get('/', requireUser(services), async (_req, res) => res.json({ policies: (await policies.list()).map(publicPolicy) }));

  /** Shown while someone fills in a request: this is the chain it will go through. */
  router.post('/preview', requireUser(services), async (req, res) => {
    const input = z.object({ category: z.enum(CATEGORIES), amount }).parse(req.body);
    const { policy, steps } = await policies.plan({ submitter: req.user, ...input });
    res.json({
      policy: policy && { name: policy.name, version: policy.version },
      steps: steps.map(({ role, label, staffed, candidates }) => ({ role, label, staffed, candidates: candidates.map((c) => c.name) })),
    });
  });

  router.post('/', admin, async (req, res) => {
    res.status(201).json(publicPolicy(await policies.create(Policy.parse(req.body), req.user, req.ip)));
  });
  router.put('/:id', admin, async (req, res) => {
    res.json(publicPolicy(await policies.update(req.params.id, Policy.parse(req.body), req.user, req.ip)));
  });
  router.delete('/:id', admin, async (req, res) => {
    await policies.remove(req.params.id, req.user, req.ip);
    res.json({ ok: true });
  });
  return router;
}
