import { supabase } from '@/lib/supabase';
import {
  COMMUNITY_REACTIONS,
  normalizeReactionType,
  type CommunityReactionType,
} from '@/lib/communityReactions';

export { COMMUNITY_REACTIONS };
export type { CommunityReactionType };

export type CommunityPost = {
  id: string;
  author_id: string | null;
  body: string;
  is_anonymous: boolean;
  created_at: string;
  is_mine: boolean;
  comment_count: number;
  reaction_summary: Record<string, number>;
};

export type CommunityComment = {
  id: string;
  post_id: string;
  author_id: string | null;
  body: string;
  is_anonymous: boolean;
  created_at: string;
  is_mine: boolean;
  reaction_summary: Record<string, number>;
};

export type CommunityAuthor = { user_id: string; full_name: string | null; avatar_url: string | null };

export const COMMUNITY_POSTS_PAGE_SIZE = 20;
export const COMMUNITY_COMMENTS_PAGE_SIZE = 50;
const IN_BATCH_SIZE = 40;

// Session caches so a screen can paint instantly from what another screen
// already loaded. Posts are keyed by id; authors by user id.
const postCache = new Map<string, CommunityPost>();
const authorCache = new Map<string, CommunityAuthor>();

export function getCachedCommunityPost(id: string): CommunityPost | null {
  return postCache.get(id) ?? null;
}
export function cacheCommunityPosts(posts: CommunityPost[]): void {
  posts.forEach((post) => postCache.set(post.id, post));
}
export function getCachedCommunityAuthors(): Map<string, CommunityAuthor> {
  return new Map(authorCache);
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** One page of the feed, newest first. Pass the last post's created_at to load older ones. */
export async function fetchCommunityPostsPage(before?: string | null, limit: number = COMMUNITY_POSTS_PAGE_SIZE): Promise<CommunityPost[]> {
  if (!supabase) return [];
  let query = (supabase.from('community_posts_public' as any) as any)
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (before) query = query.lt('created_at', before);
  const { data, error } = await query;
  if (error) throw error;
  const posts = (Array.isArray(data) ? data : []) as CommunityPost[];
  cacheCommunityPosts(posts);
  return posts;
}

export async function fetchCommunityPost(postId: string): Promise<CommunityPost | null> {
  if (!supabase) return null;
  const { data, error } = await (supabase.from('community_posts_public' as any) as any)
    .select('*')
    .eq('id', postId)
    .maybeSingle();
  if (error) throw error;
  const post = (data ?? null) as CommunityPost | null;
  if (post) postCache.set(post.id, post);
  return post;
}

/**
 * The newest `limit` comments of a post, returned OLDEST FIRST. Pass the
 * oldest shown comment's created_at as `before` to load the page before it.
 */
export async function fetchCommunityCommentsPage(postId: string, before?: string | null, limit: number = COMMUNITY_COMMENTS_PAGE_SIZE): Promise<CommunityComment[]> {
  if (!supabase) return [];
  let query = (supabase.from('community_comments_public' as any) as any)
    .select('*')
    .eq('post_id', postId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (before) query = query.lt('created_at', before);
  const { data, error } = await query;
  if (error) throw error;
  const rows = (Array.isArray(data) ? data : []) as CommunityComment[];
  return rows.reverse();
}

/** Authors for these user ids only. Ids already seen this session are not fetched again. */
export async function fetchCommunityAuthorsByIds(ids: Array<string | null | undefined>): Promise<Map<string, CommunityAuthor>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))].filter((id) => !authorCache.has(id));
  if (supabase && wanted.length) {
    const results = await Promise.all(chunk(wanted, IN_BATCH_SIZE).map(async (batch) => {
      const { data, error } = await (supabase!.from('community_authors' as any) as any)
        .select('user_id,full_name,avatar_url')
        .in('user_id', batch);
      if (error) throw error;
      return (Array.isArray(data) ? data : []) as CommunityAuthor[];
    }));
    results.flat().forEach((row) => authorCache.set(row.user_id, row));
  }
  return getCachedCommunityAuthors();
}

/** The user's own reactions on exactly these posts and comments. Keys are `post:<id>` / `comment:<id>`. */
export async function fetchMyReactionsFor(
  userId: string,
  target: { postIds?: string[]; commentIds?: string[] },
): Promise<Map<string, CommunityReactionType>> {
  const out = new Map<string, CommunityReactionType>();
  if (!supabase) return out;
  const posts = target.postIds ?? [];
  const comments = target.commentIds ?? [];
  const jobs: Array<Promise<void>> = [];
  const run = (column: 'post_id' | 'comment_id', ids: string[]) => {
    chunk(ids, IN_BATCH_SIZE).forEach((batch) => {
      jobs.push((async () => {
        const { data, error } = await (supabase!.from('community_reactions' as any) as any)
          .select('post_id,comment_id,type')
          .eq('user_id', userId)
          .in(column, batch);
        if (error) throw error;
        (Array.isArray(data) ? data : []).forEach((row: { post_id: string | null; comment_id: string | null; type: string }) => {
          const type = normalizeReactionType(row.type);
          if (!type) return;
          if (row.post_id) out.set(`post:${row.post_id}`, type);
          if (row.comment_id) out.set(`comment:${row.comment_id}`, type);
        });
      })());
    });
  };
  run('post_id', posts);
  run('comment_id', comments);
  await Promise.all(jobs);
  return out;
}

export async function createCommunityPost(userId: string, body: string, isAnonymous: boolean): Promise<void> {
  if (!supabase) throw new Error('offline');
  const { error } = await (supabase.from('community_posts' as any) as any)
    .insert({ author_id: userId, body, is_anonymous: isAnonymous });
  if (error) throw error;
}

export async function createCommunityComment(userId: string, postId: string, body: string, isAnonymous: boolean): Promise<void> {
  if (!supabase) throw new Error('offline');
  const { error } = await (supabase.from('community_comments' as any) as any)
    .insert({ post_id: postId, author_id: userId, body, is_anonymous: isAnonymous });
  if (error) throw error;
}

/**
 * Set (or clear, with type = null) the user's single reaction on a post or comment.
 * One row per user and target: UNIQUE (user_id, post_id) / (user_id, comment_id),
 * so a change is one upsert. Clearing deletes by user and target.
 */
export async function setCommunityReaction(
  userId: string,
  target: { postId?: string; commentId?: string },
  type: CommunityReactionType | null,
): Promise<void> {
  if (!supabase) throw new Error('offline');
  const column = target.postId ? 'post_id' : 'comment_id';
  const targetId = (target.postId ?? target.commentId) as string;
  const table = () => supabase!.from('community_reactions' as any) as any;
  if (type === null) {
    const { error } = await table().delete().eq('user_id', userId).eq(column, targetId);
    if (error) throw error;
    return;
  }
  const { error } = await table().upsert(
    { user_id: userId, post_id: target.postId ?? null, comment_id: target.commentId ?? null, type },
    { onConflict: `user_id,${column}` },
  );
  if (!error) return;
  // Fallback if the upsert is refused (e.g. no UPDATE policy yet): replace the row.
  const del = await table().delete().eq('user_id', userId).eq(column, targetId);
  if (del.error) throw error;
  const ins = await table().insert({ user_id: userId, post_id: target.postId ?? null, comment_id: target.commentId ?? null, type });
  if (ins.error) throw ins.error;
}

export async function softDeleteCommunityPost(userId: string, postId: string): Promise<void> {
  if (!supabase) throw new Error('offline');
  const { error } = await (supabase.from('community_posts' as any) as any)
    .update({ deleted_at: new Date().toISOString(), deleted_by: userId })
    .eq('id', postId);
  if (error) throw error;
}

export async function softDeleteCommunityComment(userId: string, commentId: string): Promise<void> {
  if (!supabase) throw new Error('offline');
  const { error } = await (supabase.from('community_comments' as any) as any)
    .update({ deleted_at: new Date().toISOString(), deleted_by: userId })
    .eq('id', commentId);
  if (error) throw error;
}

export async function reportCommunityContent(userId: string, target: { postId?: string; commentId?: string }, reason: string): Promise<void> {
  if (!supabase) throw new Error('offline');
  const { error } = await (supabase.from('community_reports' as any) as any)
    .insert({ reporter_id: userId, post_id: target.postId ?? null, comment_id: target.commentId ?? null, reason });
  if (error) throw error;
}

export type CommunityReport = {
  id: string;
  reporter_id: string;
  post_id: string | null;
  comment_id: string | null;
  reason: string;
  status: string;
  created_at: string;
};

export async function fetchCommunityReports(): Promise<CommunityReport[]> {
  if (!supabase) return [];
  const { data, error } = await (supabase.from('community_reports' as any) as any)
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return (Array.isArray(data) ? data : []) as CommunityReport[];
}

export async function fetchCommunityPostsAdmin(): Promise<CommunityPost[]> {
  if (!supabase) return [];
  const { data, error } = await (supabase.from('community_posts' as any) as any)
    .select('id,author_id,body,is_anonymous,created_at')
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return (Array.isArray(data) ? data : []).map((row: any) => ({ ...row, is_mine: false, comment_count: 0, reaction_summary: {} })) as CommunityPost[];
}

export async function updateCommunityReportStatus(reportId: string, status: 'reviewed' | 'dismissed'): Promise<void> {
  if (!supabase) throw new Error('offline');
  const { error } = await (supabase.from('community_reports' as any) as any)
    .update({ status })
    .eq('id', reportId);
  if (error) throw error;
}

export async function fetchCommunityReportTarget(report: CommunityReport): Promise<string | null> {
  if (!supabase) return null;
  if (report.post_id) {
    const { data } = await (supabase.from('community_posts' as any) as any).select('body').eq('id', report.post_id).maybeSingle();
    return (data as any)?.body ?? null;
  }
  if (report.comment_id) {
    const { data } = await (supabase.from('community_comments' as any) as any).select('body').eq('id', report.comment_id).maybeSingle();
    return (data as any)?.body ?? null;
  }
  return null;
}

