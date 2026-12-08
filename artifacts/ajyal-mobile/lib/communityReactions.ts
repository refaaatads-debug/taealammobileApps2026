// Pure helpers for the professional community: reaction types, optimistic
// summary updates, list merging and time labels. No React / Supabase imports so
// they can be unit-tested with node --test.

export type CommunityReactionType = 'like' | 'love' | 'haha' | 'wow' | 'sad' | 'angry';

export type ReactionMeta = {
  type: CommunityReactionType;
  emoji: string;
  labelAr: string;
  labelEn: string;
  /** Text color used for the active reaction label. */
  color: string;
};

export const COMMUNITY_REACTIONS: ReactionMeta[] = [
  { type: 'like', emoji: '👍', labelAr: 'أعجبني', labelEn: 'Like', color: '#173E8C' },
  { type: 'love', emoji: '❤️', labelAr: 'أحببته', labelEn: 'Love', color: '#E0526A' },
  { type: 'haha', emoji: '😂', labelAr: 'أضحكني', labelEn: 'Haha', color: '#B7791F' },
  { type: 'wow', emoji: '😮', labelAr: 'أدهشني', labelEn: 'Wow', color: '#B7791F' },
  { type: 'sad', emoji: '😢', labelAr: 'أحزنني', labelEn: 'Sad', color: '#B7791F' },
  { type: 'angry', emoji: '😡', labelAr: 'أغضبني', labelEn: 'Angry', color: '#D9480F' },
];

const BY_TYPE = new Map(COMMUNITY_REACTIONS.map((r) => [r.type, r] as const));

export function reactionMeta(type: CommunityReactionType): ReactionMeta {
  return BY_TYPE.get(type) as ReactionMeta;
}

/** Old rows may still hold 'useful' / 'thanks' until the database migration runs. */
export function normalizeReactionType(value: string | null | undefined): CommunityReactionType | null {
  if (!value) return null;
  if (value === 'useful') return 'like';
  if (value === 'thanks') return 'love';
  return BY_TYPE.has(value as CommunityReactionType) ? (value as CommunityReactionType) : null;
}

export type ReactionSummary = Record<string, number>;

/** Merge legacy keys into the new types and drop unknown keys and non-positive counts. */
export function normalizeSummary(summary: ReactionSummary | null | undefined): ReactionSummary {
  const out: ReactionSummary = {};
  for (const [key, raw] of Object.entries(summary ?? {})) {
    const type = normalizeReactionType(key);
    const count = Number(raw);
    if (!type || !Number.isFinite(count) || count <= 0) continue;
    out[type] = (out[type] ?? 0) + count;
  }
  return out;
}

export function totalReactions(summary: ReactionSummary | null | undefined): number {
  return Object.values(normalizeSummary(summary)).reduce((sum, n) => sum + n, 0);
}

/** Most used reaction types first (ties follow the picker order). */
export function topReactionTypes(summary: ReactionSummary | null | undefined, limit = 3): CommunityReactionType[] {
  const normalized = normalizeSummary(summary);
  return COMMUNITY_REACTIONS
    .map((r, index) => ({ type: r.type, count: normalized[r.type] ?? 0, index }))
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count || a.index - b.index)
    .slice(0, limit)
    .map((r) => r.type);
}

/** Summary after the user's reaction changes from `previous` to `next` (null = none). */
export function applyReaction(
  summary: ReactionSummary | null | undefined,
  previous: CommunityReactionType | null,
  next: CommunityReactionType | null,
): ReactionSummary {
  const out = normalizeSummary(summary);
  if (previous === next) return out;
  if (previous) {
    const left = (out[previous] ?? 0) - 1;
    if (left > 0) out[previous] = left; else delete out[previous];
  }
  if (next) out[next] = (out[next] ?? 0) + 1;
  return out;
}

/** Tapping the reaction you already have removes it; any other pick replaces it. */
export function nextReaction(current: CommunityReactionType | null, picked: CommunityReactionType): CommunityReactionType | null {
  return current === picked ? null : picked;
}

// ---------------------------------------------------------------- lists

type WithId = { id: string };
type Dated = WithId & { created_at: string };

const LOCAL_PREFIX = 'local-';
export function isLocalId(id: string): boolean {
  return id.startsWith(LOCAL_PREFIX);
}
export function makeLocalId(seed: number = Date.now()): string {
  return `${LOCAL_PREFIX}${seed}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Merge a freshly fetched NEWEST-FIRST page into the list we already show.
 * If the fresh page is shorter than `pageSize` it is the whole list. Otherwise
 * keep the already loaded items older than the fresh page and drop the ones
 * inside its range that the server no longer returns (deleted).
 */
export function mergeNewestFirst<T extends Dated>(existing: T[], fresh: T[], pageSize: number): T[] {
  if (fresh.length < pageSize) return fresh;
  const oldestFresh = fresh[fresh.length - 1].created_at;
  const freshIds = new Set(fresh.map((p) => p.id));
  const older = existing.filter((p) => !freshIds.has(p.id) && p.created_at < oldestFresh);
  return [...fresh, ...older];
}

/** Append an older page (newest-first) without duplicating items. */
export function appendOlder<T extends WithId>(existing: T[], older: T[]): T[] {
  const ids = new Set(existing.map((p) => p.id));
  return [...existing, ...older.filter((p) => !ids.has(p.id))];
}

/**
 * Merge the latest comments page (OLDEST-FIRST, newest `pageSize`) into the
 * shown list. Optimistic (local-) comments stay at the end until replaced.
 */
export function mergeLatestComments<T extends Dated>(existing: T[], latest: T[], pageSize: number): T[] {
  const pending = existing.filter((c) => isLocalId(c.id));
  const confirmed = existing.filter((c) => !isLocalId(c.id));
  let base: T[];
  if (latest.length < pageSize) {
    base = latest;
  } else {
    const oldestLatest = latest[0].created_at;
    const latestIds = new Set(latest.map((c) => c.id));
    base = [...confirmed.filter((c) => !latestIds.has(c.id) && c.created_at < oldestLatest), ...latest];
  }
  return [...base, ...pending];
}

// ---------------------------------------------------------------- misc

/** Serialise async work per key so quick taps on one post apply in order. */
export function createKeyedQueue() {
  const tails = new Map<string, Promise<unknown>>();
  return function enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = tails.get(key) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(task);
    const tail = run.catch(() => undefined);
    tails.set(key, tail);
    void tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
    return run;
  };
}

/** Stable 0..2 index so one author always gets the same avatar color. */
export function avatarToneIndex(seed: string | null | undefined): number {
  const text = seed ?? '';
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return hash % 3;
}

function plural(value: number, one: string, two: string, few: string, many: string): string {
  if (value === 1) return one;
  if (value === 2) return two;
  if (value >= 3 && value <= 10) return `${value} ${few}`;
  return `${value} ${many}`;
}

export function communityTimeLabel(value: string, locale: string, now: number = Date.now()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const isAr = !locale.startsWith('en');
  const digits = (n: number) => new Intl.NumberFormat(locale, { useGrouping: false }).format(n);
  const diff = Math.max(0, now - date.getTime());
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return isAr ? 'الآن' : 'Just now';
  if (minutes < 60) {
    if (!isAr) return `${minutes} min ago`;
    return `منذ ${plural(minutes, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة').replace(/\d+/, (m) => digits(Number(m)))}`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    if (!isAr) return `${hours} h ago`;
    return `منذ ${plural(hours, 'ساعة', 'ساعتين', 'ساعات', 'ساعة').replace(/\d+/, (m) => digits(Number(m)))}`;
  }
  const days = Math.floor(hours / 24);
  if (days === 1) return isAr ? 'أمس' : 'Yesterday';
  if (days < 7) {
    if (!isAr) return `${days} days ago`;
    return `منذ ${plural(days, 'يوم', 'يومين', 'أيام', 'يوماً').replace(/\d+/, (m) => digits(Number(m)))}`;
  }
  return date.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}
