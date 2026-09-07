import { createEvaluationsWriter } from './evaluations.write.js';
import { createEvaluationsReader } from './evaluations.read.js';
import { createEvaluationsMetrics } from './evaluations.metrics.js';
import { createEvaluationsRevisions } from './evaluations.revisions.js';


export function createEvaluationsRepository(db, { logger } = {}) {
  return {
    ...createEvaluationsWriter(db),
    ...createEvaluationsReader(db, { logger }),
    ...createEvaluationsMetrics(db),
    ...createEvaluationsRevisions(db),
  };
}
