import { supabase } from '@/lib/supabase';

export type CommunityReactionType = 'like' | 'love' | 'useful' | 'thanks';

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

export const COMMUNITY_REACTIONS: { type: CommunityReactionType; icon: string; labelAr: string; labelEn: string }[] = [
  { type: 'like', icon: 'thumbs-up', labelAr: 'إعجاب', labelEn: 'Like' },
  { type: 'love', icon: 'heart', labelAr: 'أحببته', labelEn: 'Love' },
  { type: 'useful', icon: 'star', labelAr: 'مفيد', labelEn: 'Useful' },
  { type: 'thanks', icon: 'award', labelAr: 'شكراً', labelEn: 'Thanks' },
];

export async function fetchCommunityPosts(): Promise<CommunityPost[]> {
  if (!supabase) return [];
  const { data, error } = await (supabase.from('community_posts_public' as any) as any)
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return (Array.isArray(data) ? data : []) as CommunityPost[];
}

export async function fetchCommunityComments(postId: string): Promise<CommunityComment[]> {
  if (!supabase) return [];
  const { data, error } = await (supabase.from('community_comments_public' as any) as any)
    .select('*')
    .eq('post_id', postId)
    .order('created_at', { ascending: true })
    .limit(300);
  if (error) throw error;
  return (Array.isArray(data) ? data : []) as CommunityComment[];
}

export async function fetchCommunityAuthors(): Promise<Map<string, CommunityAuthor>> {
  if (!supabase) return new Map();
  const { data, error } = await (supabase.from('community_authors' as any) as any)
    .select('user_id,full_name,avatar_url');
  if (error) throw error;
  const map = new Map<string, CommunityAuthor>();
  (Array.isArray(data) ? data : []).forEach((row: CommunityAuthor) => map.set(row.user_id, row));
  return map;
}

export async function fetchMyCommunityReactions(userId: string): Promise<{ id: string; post_id: string | null; comment_id: string | null; type: CommunityReactionType }[]> {
  if (!supabase) return [];
  const { data, error } = await (supabase.from('community_reactions' as any) as any)
    .select('id,post_id,comment_id,type')
    .eq('user_id', userId);
  if (error) throw error;
  return (Array.isArray(data) ? data : []) as { id: string; post_id: string | null; comment_id: string | null; type: CommunityReactionType }[];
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

export async function addCommunityReaction(userId: string, target: { postId?: string; commentId?: string }, type: CommunityReactionType): Promise<void> {
  if (!supabase) throw new Error('offline');
  const { error } = await (supabase.from('community_reactions' as any) as any)
    .insert({ post_id: target.postId ?? null, comment_id: target.commentId ?? null, user_id: userId, type });
  if (error) throw error;
}

export async function removeCommunityReaction(reactionId: string): Promise<void> {
  if (!supabase) throw new Error('offline');
  const { error } = await (supabase.from('community_reactions' as any) as any)
    .delete()
    .eq('id', reactionId);
  if (error) throw error;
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
