import React, { useCallback, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAjyal } from '@/hooks/useAjyal';
import { EmptyState, Header, Icon, LoadingBlock, Screen } from '@/components/AjyalUI';
import { CommunityAvatar, CommunityPostCard, communityTimeLabel } from '@/components/CommunityPostCard';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';
import { supabase } from '@/lib/supabase';
import {
  addCommunityReaction,
  createCommunityComment,
  fetchCommunityAuthors,
  fetchCommunityComments,
  fetchMyCommunityReactions,
  removeCommunityReaction,
  softDeleteCommunityComment,
  type CommunityComment,
  type CommunityPost,
  type CommunityReactionType,
} from '@/lib/community';

export default function CommunityPostScreen() {
  const colors = useColors();
  const { t, direction, locale, formatNumber } = useAppPreferences();
  const { role, roleResolved, profile } = useAjyal();
  const params = useLocalSearchParams<{ id?: string }>();
  const postId = typeof params.id === 'string' ? params.id : '';
  const allowed = role === 'teacher' || role === 'admin';
  const [post, setPost] = useState<CommunityPost | null>(null);
  const [comments, setComments] = useState<CommunityComment[] | null>(null);
  const [authors, setAuthors] = useState(new Map());
  const [myReactions, setMyReactions] = useState(new Map<string, { id: string; type: CommunityReactionType }>());
  const [loadError, setLoadError] = useState(false);
  const [draft, setDraft] = useState('');
  const [anonymousComment, setAnonymousComment] = useState(false);
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    if (!profile?.id || !postId || !supabase) return;
    try {
      setLoadError(false);
      const [postResult, nextComments, nextAuthors, nextReactions] = await Promise.all([
        (supabase.from('community_posts_public' as any) as any).select('*').eq('id', postId).maybeSingle(),
        fetchCommunityComments(postId),
        fetchCommunityAuthors(),
        fetchMyCommunityReactions(profile.id),
      ]);
      if (postResult.error) throw postResult.error;
      setPost((postResult.data ?? null) as CommunityPost | null);
      setComments(nextComments);
      setAuthors(nextAuthors);
      const reactionMap = new Map<string, { id: string; type: CommunityReactionType }>();
      nextReactions.forEach((r) => {
        if (r.post_id) reactionMap.set(`post:${r.post_id}`, { id: r.id, type: r.type });
        if (r.comment_id) reactionMap.set(`comment:${r.comment_id}`, { id: r.id, type: r.type });
      });
      setMyReactions(reactionMap);
    } catch {
      setLoadError(true);
    }
  }, [profile?.id, postId]);

  useFocusEffect(useCallback(() => {
    let active = true;
    const run = async () => { if (active) await load(); };
    void run();
    const timer = setInterval(() => { void run(); }, 20_000);
    return () => { active = false; clearInterval(timer); };
  }, [load]));

  const togglePostReaction = useCallback(async (type: CommunityReactionType) => {
    if (!profile?.id || !post) return;
    const existing = myReactions.get(`post:${post.id}`);
    try {
      if (existing && existing.type === type) {
        await removeCommunityReaction(existing.id);
      } else {
        if (existing) await removeCommunityReaction(existing.id);
        await addCommunityReaction(profile.id, { postId: post.id }, type);
      }
    } catch {
      Alert.alert(t('تعذر تحديث التفاعل', 'Could not update reaction'), t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.'));
    }
    await load();
  }, [profile?.id, post, myReactions, load, t]);

  const toggleCommentReaction = useCallback(async (comment: CommunityComment) => {
    if (!profile?.id) return;
    const existing = myReactions.get(`comment:${comment.id}`);
    try {
      if (existing) {
        await removeCommunityReaction(existing.id);
      } else {
        await addCommunityReaction(profile.id, { commentId: comment.id }, 'like');
      }
    } catch {
      Alert.alert(t('تعذر تحديث التفاعل', 'Could not update reaction'), t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.'));
    }
    await load();
  }, [profile?.id, myReactions, load, t]);

  const deleteComment = useCallback((comment: CommunityComment) => {
    if (!profile?.id) return;
    Alert.alert(t('حذف التعليق؟', 'Delete comment?'), t('سيُخفى التعليق عن المجتمع.', 'The comment will be hidden from the community.'), [
      { text: t('تراجع', 'Go back'), style: 'cancel' },
      {
        text: t('حذف', 'Delete'), style: 'destructive', onPress: () => {
          void (async () => {
            try {
              await softDeleteCommunityComment(profile.id, comment.id);
            } catch {
              Alert.alert(t('تعذر حذف التعليق', 'Could not delete the comment'), t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.'));
            }
            await load();
          })();
        },
      },
    ]);
  }, [profile?.id, load, t]);

  const sendComment = useCallback(async () => {
    if (!profile?.id || !postId || sending) return;
    const text = draft.trim();
    if (!text) return;
    setSending(true);
    try {
      await createCommunityComment(profile.id, postId, text, anonymousComment);
      setDraft('');
      setAnonymousComment(false);
    } catch {
      Alert.alert(t('تعذر إرسال التعليق', 'Could not send the comment'), t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.'));
    }
    setSending(false);
    await load();
  }, [profile?.id, postId, draft, anonymousComment, sending, load, t]);

  return (
    <Screen scroll={false} contentStyle={styles.screenContent}>
      <Header title={t('المنشور', 'Post')} onBack={() => router.back()} />
      {roleResolved && !allowed ? (
        <EmptyState icon="alert-circle" title={t('هذه الصفحة للمعلمين', 'Teachers only')} body={t('المجتمع المهنى مخصص لمعلمي المنصة.', 'The professional community is for platform teachers.')} />
      ) : !roleResolved || (post === null && comments === null && !loadError) ? (
        <LoadingBlock />
      ) : loadError ? (
        <EmptyState icon="alert-circle" title={t('تعذر تحميل المنشور', 'Unable to load the post')} body={t('تحقق من اتصالك ثم أعد المحاولة.', 'Check your connection and try again.')} action={t('إعادة المحاولة', 'Try again')} onAction={() => void load()} />
      ) : !post ? (
        <EmptyState icon="inbox" title={t('المنشور غير موجود', 'Post not found')} body={t('ربما حُذف هذا المنشور.', 'This post may have been deleted.')} />
      ) : (
        <>
          <ScrollView style={styles.scrollArea} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            <CommunityPostCard
              post={post}
              authors={authors}
              isAdmin={role === 'admin'}
              expandBody
              myReaction={myReactions.get(`post:${post.id}`)?.type ?? null}
              onToggleReaction={(type) => { void togglePostReaction(type); }}
              onDeleted={() => {
                if (!profile?.id) return;
                void (async () => {
                  try {
                    const { softDeleteCommunityPost } = await import('@/lib/community');
                    await softDeleteCommunityPost(profile.id, post.id);
                    router.back();
                  } catch {
                    Alert.alert(t('تعذر حذف المنشور', 'Could not delete the post'), t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.'));
                  }
                })();
              }}
            />
            <Text style={[styles.commentsTitle, { color: colors.foreground, writingDirection: direction }]}>{t('التعليقات', 'Comments')} ({formatNumber(comments?.length ?? 0)})</Text>
            {(comments ?? []).map((comment) => {
              const author = comment.author_id ? authors.get(comment.author_id) : undefined;
              const likes = (comment.reaction_summary ?? {}).like ?? 0;
              const liked = Boolean(myReactions.get(`comment:${comment.id}`));
              return (
                <View key={comment.id} style={styles.commentRow}>
                  <View style={styles.commentBody}>
                    <View style={[styles.commentCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                      <View style={styles.commentHeader}>
                        {(comment.is_mine || role === 'admin') ? (
                          <Pressable accessibilityRole="button" accessibilityLabel={t('حذف التعليق', 'Delete comment')} hitSlop={8} onPress={() => deleteComment(comment)}>
                            <Icon name="trash-2" size={13} color={colors.mutedForeground} />
                          </Pressable>
                        ) : <View />}
                        <Text style={[styles.commentAuthor, { color: colors.foreground, writingDirection: direction }]}>
                          {comment.is_anonymous && !comment.author_id ? t('معلم مجهول', 'Anonymous teacher') : (author?.full_name ?? t('معلم', 'Teacher'))}
                        </Text>
                      </View>
                      <Text style={[styles.commentText, { color: colors.foreground, writingDirection: direction }]}>{comment.body}</Text>
                    </View>
                    <View style={styles.commentMeta}>
                      <Text style={[styles.commentMetaText, { color: colors.mutedForeground }]}>{communityTimeLabel(comment.created_at, locale)}</Text>
                      <Pressable accessibilityRole="button" onPress={() => { void toggleCommentReaction(comment); }}>
                        <Text style={[styles.commentLike, { color: liked ? colors.primary : colors.mutedForeground }]}>{t('إعجاب', 'Like')} · {formatNumber(likes)}</Text>
                      </Pressable>
                    </View>
                  </View>
                  <CommunityAvatar name={author?.full_name} anonymous={comment.is_anonymous && !comment.author_id} size={32} />
                </View>
              );
            })}
          </ScrollView>
          <View style={[styles.composerBar, { backgroundColor: colors.card, borderTopColor: colors.border }]}>
            <Pressable
              accessibilityRole="button"
              disabled={sending || !draft.trim()}
              onPress={() => { void sendComment(); }}
              style={[styles.sendButton, { backgroundColor: sending || !draft.trim() ? colors.muted : colors.teal }]}
            >
              <Icon name="send" size={15} color="#FFFFFF" />
            </Pressable>
            <View style={[styles.commentInputWrap, { backgroundColor: colors.muted }]}>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                placeholder={t('اكتب تعليقاً...', 'Write a comment...')}
                placeholderTextColor={colors.mutedForeground}
                style={[styles.commentInput, { color: colors.foreground, textAlign: direction === 'rtl' ? 'right' : 'left', writingDirection: direction }]}
                maxLength={2000}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: anonymousComment }}
                accessibilityLabel={t('تعليق كمجهول', 'Comment anonymously')}
                onPress={() => setAnonymousComment((v) => !v)}
                style={[styles.anonToggle, { backgroundColor: anonymousComment ? '#2A3442' : colors.navySoft }]}
              >
                <Icon name={anonymousComment ? 'eye-off' : 'eye'} size={13} color={anonymousComment ? '#FFFFFF' : colors.mutedForeground} />
              </Pressable>
            </View>
            <CommunityAvatar name={anonymousComment ? null : profile?.displayName} anonymous={anonymousComment} size={36} />
          </View>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screenContent: { paddingHorizontal: 18 },
  scrollArea: { flex: 1 },
  scrollContent: { paddingBottom: 12 },
  commentsTitle: { fontSize: 13, fontFamily: 'Inter_700Bold', marginBottom: 10, marginTop: 4, textAlign: 'right' },
  commentRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  commentBody: { flex: 1 },
  commentCard: { borderRadius: 14, borderWidth: 1, padding: 10 },
  commentHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  commentAuthor: { fontSize: 12.5, fontFamily: 'Inter_700Bold' },
  commentText: { fontSize: 12.5, lineHeight: 20, fontFamily: 'Inter_400Regular', marginTop: 4, textAlign: 'right' },
  commentMeta: { flexDirection: 'row', gap: 12, marginTop: 4, paddingHorizontal: 6, justifyContent: 'flex-end' },
  commentMetaText: { fontSize: 10.5, fontFamily: 'Inter_400Regular' },
  commentLike: { fontSize: 10.5, fontFamily: 'Inter_600SemiBold' },
  composerBar: { borderTopWidth: 1, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  sendButton: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  commentInputWrap: { flex: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 4, flexDirection: 'row', alignItems: 'center' },
  commentInput: { flex: 1, fontSize: 12.5, fontFamily: 'Inter_400Regular', paddingVertical: 8 },
  anonToggle: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
});
