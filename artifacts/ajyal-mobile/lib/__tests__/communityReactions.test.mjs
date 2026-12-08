import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyReaction, nextReaction, normalizeReactionType, normalizeSummary, totalReactions, topReactionTypes,
  mergeNewestFirst, appendOlder, mergeLatestComments, createKeyedQueue, makeLocalId, isLocalId,
  avatarToneIndex, communityTimeLabel, COMMUNITY_REACTIONS,
} from '../communityReactions.ts';

test('six reactions', () => {
  assert.deepEqual(COMMUNITY_REACTIONS.map((r) => r.type), ['like', 'love', 'haha', 'wow', 'sad', 'angry']);
});
test('legacy values map', () => {
  assert.equal(normalizeReactionType('useful'), 'like');
  assert.equal(normalizeReactionType('thanks'), 'love');
  assert.equal(normalizeReactionType('wow'), 'wow');
  assert.equal(normalizeReactionType('zzz'), null);
  assert.deepEqual(normalizeSummary({ useful: 2, like: 1, thanks: 1 }), { like: 3, love: 1 });
});
test('applyReaction add / switch / remove', () => {
  assert.deepEqual(applyReaction({}, null, 'like'), { like: 1 });
  assert.deepEqual(applyReaction({ like: 1 }, 'like', 'love'), { love: 1 });
  assert.deepEqual(applyReaction({ like: 2 }, 'like', null), { like: 1 });
  assert.deepEqual(applyReaction({ like: 2 }, 'like', 'like'), { like: 2 });
  assert.equal(totalReactions(applyReaction(null, null, 'wow')), 1);
});
test('nextReaction toggles same', () => {
  assert.equal(nextReaction('like', 'like'), null);
  assert.equal(nextReaction('like', 'sad'), 'sad');
  assert.equal(nextReaction(null, 'sad'), 'sad');
});
test('topReactionTypes order', () => {
  assert.deepEqual(topReactionTypes({ love: 5, like: 2, angry: 9, wow: 1 }, 3), ['angry', 'love', 'like']);
  assert.deepEqual(topReactionTypes(null), []);
});
test('mergeNewestFirst', () => {
  const mk = (id, t) => ({ id, created_at: t });
  assert.deepEqual(mergeNewestFirst([mk('a', '3'), mk('b', '2')], [mk('c', '4'), mk('a', '3')], 5).map((x) => x.id), ['c', 'a']);
  const full = mergeNewestFirst([mk('a', '5'), mk('b', '4'), mk('z', '1')], [mk('n', '6'), mk('a', '5')], 2);
  assert.deepEqual(full.map((x) => x.id), ['n', 'a', 'b', 'z']);
});
test('appendOlder dedupes', () => {
  assert.deepEqual(appendOlder([{ id: 'a' }], [{ id: 'a' }, { id: 'b' }]).map((x) => x.id), ['a', 'b']);
});
test('mergeLatestComments keeps pending', () => {
  const mk = (id, t) => ({ id, created_at: t });
  const pend = makeLocalId(1);
  assert.ok(isLocalId(pend));
  const out = mergeLatestComments([mk('a', '1'), mk(pend, '9')], [mk('a', '1'), mk('b', '2')], 50);
  assert.deepEqual(out.map((x) => x.id), ['a', 'b', pend]);
});
test('keyed queue serialises per key', async () => {
  const q = createKeyedQueue();
  const log = [];
  const slow = q('k', async () => { await new Promise((r) => setTimeout(r, 30)); log.push(1); });
  const fast = q('k', async () => { log.push(2); });
  const other = q('o', async () => { log.push(0); });
  await Promise.all([slow, fast, other]);
  assert.deepEqual(log, [0, 1, 2]);
  await assert.rejects(q('k', async () => { throw new Error('x'); }));
  await q('k', async () => log.push(3));
  assert.equal(log.at(-1), 3);
});
test('avatar tone stable in range', () => {
  const i = avatarToneIndex('user-1');
  assert.equal(i, avatarToneIndex('user-1'));
  assert.ok(i >= 0 && i <= 2);
  assert.ok(avatarToneIndex(null) >= 0);
});
test('time labels', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');
  const ago = (ms) => new Date(now - ms).toISOString();
  assert.equal(communityTimeLabel(ago(10_000), 'ar-SA', now), 'الآن');
  assert.equal(communityTimeLabel(ago(5 * 60_000), 'ar-SA', now), 'منذ ٥ دقائق');
  assert.match(communityTimeLabel(ago(2 * 3600_000), 'ar-SA', now), /ساعت/);
  assert.equal(communityTimeLabel('bad', 'ar-SA', now), '');
});
