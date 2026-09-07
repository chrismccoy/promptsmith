import { Router } from 'express';
import { embedJson } from '../../lib/embed-json.js';
import { notFound } from '../guards.js';

export function createSharedRouter({ repository }) {
  const router = Router();

  router.get('/s/:token', (req, res) => {
    const evaluation = repository.findByShareToken(req.params.token);
    if (!evaluation) return notFound(res);

    return res.render('pages/shared', { embedded: embedJson(evaluation) });
  });

  return router;
}
