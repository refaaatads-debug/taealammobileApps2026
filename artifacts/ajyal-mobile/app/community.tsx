import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAjyal } from '@/hooks/useAjyal';
import { EmptyState, Header, Icon, LoadingBlock, Screen } from '@/components/AjyalUI';
import { CommunityAvatar, CommunityPostCard } from '@/components/CommunityPostCard';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';
import {
  addCommunityReaction,
  fetchCommunityAuthors,
  fetchCommunityPosts,
  fetchMyCommunityReactions,
  removeCommunityReaction,
  reportCommunityContent,
  softDeleteCommunityPost,
  type CommunityPost,
  type CommunityReactionType,
} from '@/lib/community';

// Last loaded feed, kept for the session so revisiting the tab renders
// instantly while the refresh runs in the background.
let feedSnapshot: { userId: string; posts: CommunityPost[]; authors: Map<unknown, unknown>; myReactions: Map<string, { id: string; type: CommunityReactionType }> } | null = null;

export default function CommunityFeedScreen() {
  const colors = useColors();
  const { t, direction } = useAppPreferences();
  const { role, roleResolved, profile } = useAjyal();
  const allowed = role === 'teacher' || role === 'admin';
  const [posts, setPosts] = useState<CommunityPost[] | null>(() => (feedSnapshot && profile?.id && feedSnapshot.userId === profile.id ? feedSnapshot.posts : null));
  const [authors, setAuthors] = useState(() => (feedSnapshot && profile?.id && feedSnapshot.userId === profile.id ? feedSnapshot.authors : new Map()));
  const [myReactions, setMyReactions] = useState<Map<string, { id: string; type: CommunityReactionType }>>(() => (feedSnapshot && profile?.id && feedSnapshot.userId === profile.id ? feedSnapshot.myReactions : new Map()));
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // The profile can resolve after the first render; seed from the snapshot then.
  useEffect(() => {
    if (posts === null && profile?.id && feedSnapshot?.userId === profile.id) {
      setPosts(feedSnapshot.posts);
      setAuthors(feedSnapshot.authors);
      setMyReactions(feedSnapshot.myReactions);
    }
  }, [posts, profile?.id]);

  const load = useCallback(async () => {
    if (!profile?.id) return;
    try {
      setLoadError(false);
      const [nextPosts, nextAuthors, nextReactions] = await Promise.all([
        fetchCommunityPosts(),
        fetchCommunityAuthors(),
        fetchMyCommunityReactions(profile.id),
      ]);
      setPosts(nextPosts);
      setAuthors(nextAuthors);
      const reactionMap = new Map<string, { id: string; type: CommunityReactionType }>();
      nextReactions.forEach((r) => {
        if (r.post_id) reactionMap.set(`post:${r.post_id}`, { id: r.id, type: r.type });
      });
      setMyReactions(reactionMap);
      feedSnapshot = { userId: profile.id, posts: nextPosts, authors: nextAuthors, myReactions: reactionMap };
    } catch {
      setLoadError(true);
    }
  }, [profile?.id]);

  useFocusEffect(useCallback(() => {
    let active = true;
    const run = async () => { if (active) await load(); };
    void run();
    const timer = setInterval(() => { void run(); }, 20_000);
    return () => { active = false; clearInterval(timer); };
  }, [load]));

  const toggleReaction = useCallback(async (post: CommunityPost, type: CommunityReactionType) => {
    if (!profile?.id) return;
    const key = `post:${post.id}`;
    const existing = myReactions.get(key);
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
  }, [profile?.id, myReactions, load, t]);

  const deletePost = useCallback(async (post: CommunityPost) => {
    if (!profile?.id) return;
    try {
      await softDeleteCommunityPost(profile.id, post.id);
    } catch {
      Alert.alert(t('تعذر حذف المنشور', 'Could not delete the post'), t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.'));
    }
    await load();
  }, [profile?.id, load, t]);

  const reportPost = useCallback((post: CommunityPost) => {
    if (!profile?.id) return;
    const send = async (reason: string) => {
      try {
        await reportCommunityContent(profile.id, { postId: post.id }, reason);
        Alert.alert(t('تم استلام البلاغ', 'Report received'), t('ستراجع الإدارة هذا المنشور.', 'The admin team will review this post.'));
      } catch {
        Alert.alert(t('تعذر إرسال البلاغ', 'Could not send the report'), t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.'));
      }
    };
    Alert.alert(t('إبلاغ عن منشور', 'Report post'), t('ما سبب البلاغ؟', 'What is the reason?'), [
      { text: t('محتوى مسيء', 'Abusive content'), onPress: () => void send('محتوى مسيء') },
      { text: t('محتوى غير مهني أو مضلل', 'Unprofessional or misleading'), onPress: () => void send('محتوى غير مهني أو مضلل') },
      { text: t('إلغاء', 'Cancel'), style: 'cancel' },
    ]);
  }, [profile?.id, t]);

  return (
    <Screen>
      <Header title={t('المجتمع المهنى', 'Professional community')} onBack={() => router.back()} />
      {roleResolved && !allowed ? (
        <EmptyState icon="alert-circle" title={t('هذه الصفحة للمعلمين', 'Teachers only')} body={t('المجتمع المهنى مخصص لمعلمي المنصة.', 'The professional community is for platform teachers.')} />
      ) : (
        <View style={styles.body}>
          <View style={[styles.notice, { backgroundColor: colors.tealSoft }]}>
            <Text style={[styles.noticeText, { color: colors.accentForeground, writingDirection: direction }]}>{t('مساحة خاصة بالمعلمين — جميع معلمي المنصة أعضاء تلقائياً', 'A teachers-only space — every platform teacher is a member automatically')}</Text>
            <Icon name="users" size={16} color={colors.teal} />
          </View>
          {role === 'teacher' ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/community-compose' as never)}
              style={({ pressed }) => [styles.composerTeaser, { backgroundColor: colors.card, borderColor: colors.border }, pressed && styles.pressed]}
            >
              <View style={[styles.anonHint, { backgroundColor: colors.navySoft }]}>
                <Icon name="eye-off" size={12} color={colors.mutedForeground} />
                <Text style={[styles.anonHintText, { color: colors.mutedForeground }]}>{t('أو كمجهول', 'or anonymous')}</Text>
              </View>
              <View style={[styles.teaserInput, { backgroundColor: colors.muted }]}>
                <Text style={[styles.teaserText, { color: colors.mutedForeground }]}>{t('شارك خبرتك أو سؤالك مع زملائك...', 'Share your experience or question...')}</Text>
              </View>
              <CommunityAvatar name={profile?.displayName} size={36} />
            </Pressable>
          ) : null}
          {!roleResolved || (posts === null && !loadError) ? (
            <LoadingBlock />
          ) : loadError && !posts?.length ? (
            <EmptyState icon="alert-circle" title={t('تعذر تحميل المجتمع', 'Unable to load the community')} body={t('تحقق من اتصالك ثم أعد المحاولة.', 'Check your connection and try again.')} action={t('إعادة المحاولة', 'Try again')} onAction={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />
          ) : posts && posts.length ? (
            <View style={styles.list}>
              {posts.map((post) => (
                <CommunityPostCard
                  key={post.id}
                  post={post}
                  authors={authors}
                  isAdmin={role === 'admin'}
                  myReaction={myReactions.get(`post:${post.id}`)?.type ?? null}
                  onToggleReaction={(type) => { void toggleReaction(post, type); }}
                  onOpenComments={() => router.push({ pathname: '/community-post', params: { id: post.id } } as never)}
                  onDeleted={() => { void deletePost(post); }}
                  onReport={() => reportPost(post)}
                />
              ))}
            </View>
          ) : (
            <EmptyState icon="users" title={t('لا توجد منشورات بعد', 'No posts yet')} body={t('كن أول من يشارك خبرة أو سؤالاً مع زملائه المعلمين.', 'Be the first to share an experience or a question with fellow teachers.')} />
          )}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { paddingTop: 8 },
  notice: { borderRadius: 12, padding: 12, marginBottom: 14, flexDirection: 'row', alignItems: 'center', gap: 8, justifyContent: 'flex-end' },
  noticeText: { fontSize: 12, lineHeight: 19, fontFamily: 'Inter_500Medium', flex: 1, textAlign: 'right' },
  composerTeaser: { borderRadius: 16, borderWidth: 1, padding: 12, marginBottom: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  teaserInput: { flex: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 10, alignItems: 'flex-end' },
  teaserText: { fontSize: 12.5, fontFamily: 'Inter_400Regular' },
  anonHint: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 4 },
  anonHintText: { fontSize: 10, fontFamily: 'Inter_600SemiBold' },
  list: { paddingBottom: 24 },
  pressed: { opacity: 0.72 },
});
