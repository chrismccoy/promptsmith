import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModuleWithDocument } from '../../helpers/browser-modules.js';

const { railState } = await loadModuleWithDocument('score-rail');

test('an account with evaluations sees its average', () => {
  const state = railState({ score: 7.4, count: 12 });

  assert.equal(state.kind, 'average');
  assert.match(state.note, /12 evaluations/);
});

test('one evaluation is not "1 evaluations"', () => {
  assert.match(railState({ score: 8.1, count: 1 }).note, /1 evaluation\b/);
});

test('an account with nothing scored sees the demo', () => {
  const state = railState({ score: null, count: 0 });

  assert.equal(state.kind, 'demo');
  assert.match(state.note, /four levels/i);
});

test('a count without a score is still the demo', () => {
  assert.equal(railState({ score: null, count: 3 }).kind, 'demo');
});
