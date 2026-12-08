import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useAjyal } from '@/hooks/useAjyal';
import { EmptyState } from '@/components/AjyalUI';
import { CommunityPostCard } from '@/components/CommunityPostCard';
import { CommunityAvatar, CommunityHeader, PostSkeleton, useRowDirection } from '@/components/CommunityParts';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';
import {
  COMMUNITY_POSTS_PAGE_SIZE,
  cacheCommunityPosts,
  fetchCommunityAuthorsByIds,
  fetchCommunityPostsPage,
  fetchMyReactionsFor,
  getCachedCommunityAuthors,
  reportCommunityContent,
  setCommunityReaction,
  softDeleteCommunityPost,
  type CommunityAuthor,
  type CommunityPost,
  type CommunityReactionType,
} from '@/lib/community';
import { appendOlder, applyReaction, createKeyedQueue, mergeNewestFirst } from '@/lib/communityReactions';

const POLL_MS = 60_000;

// Last loaded feed for the session, so coming back renders at once.
let feedSnapshot: { userId: string; posts: CommunityPost[]; myReactions: Map<string, CommunityReactionType>; reachedEnd: boolean } | null = null;

export default function CommunityFeedScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { t, direction } = useAppPreferences();
  const rowDirection = useRowDirection();
  const { role, roleResolved, profile } = useAjyal();
  const userId = profile?.id ?? null;
  const allowed = role === 'teacher' || role === 'admin';
  const snapshot = feedSnapshot && userId && feedSnapshot.userId === userId ? feedSnapshot : null;
  const [posts, setPosts] = useState<CommunityPost[] | null>(snapshot?.posts ?? null);
  const [authors, setAuthors] = useState<Map<string, CommunityAuthor>>(() => getCachedCommunityAuthors());
  const [myReactions, setMyReactions] = useState<Map<string, CommunityReactionType>>(snapshot?.myReactions ?? new Map());
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reachedEnd, setReachedEnd] = useState(snapshot?.reachedEnd ?? false);
  const postsRef = useRef<CommunityPost[] | null>(posts);
  const myRef = useRef(myReactions);
  const reachedEndRef = useRef(reachedEnd);
  reachedEndRef.current = reachedEnd;
  const inFlight = useRef(0);
  const queue = useRef(createKeyedQueue()).current;
  postsRef.current = posts;
  myRef.current = myReactions;

  useEffect(() => {
    if (posts === null && snapshot) {
      setPosts(snapshot.posts);
      setMyReactions(snapshot.myReactions);
      setReachedEnd(snapshot.reachedEnd);
    }
  }, [posts, snapshot]);

  // Authors and my reactions only for the posts that are on screen.
  const enrich = useCallback(async (list: CommunityPost[]) => {
    if (!userId || !list.length) return;
    try {
      const [nextAuthors, mine] = await Promise.all([
        fetchCommunityAuthorsByIds(list.map((p) => p.author_id)),
        fetchMyReactionsFor(userId, { postIds: list.map((p) => p.id) }),
      ]);
      setAuthors(nextAuthors);
      setMyReactions((current) => {
        const merged = new Map(current);
        list.forEach((p) => {
          const key = `post:${p.id}`;
          const value = mine.get(key);
          if (value) merged.set(key, value); else merged.delete(key);
        });
        return merged;
      });
    } catch {
      // Names and my reaction state fill in on the next refresh.
    }
  }, [userId]);

  const persist = useCallback((nextPosts: CommunityPost[], end: boolean) => {
    if (userId) feedSnapshot = { userId, posts: nextPosts, myReactions: myRef.current, reachedEnd: end };
  }, [userId]);

  const load = useCallback(async (silent: boolean) => {
    if (!userId) return;
    if (silent && inFlight.current > 0) return;
    try {
      const fresh = await fetchCommunityPostsPage(null);
      if (silent && inFlight.current > 0) return;
      cacheCommunityPosts(fresh);
      const merged = postsRef.current ? mergeNewestFirst(postsRef.current, fresh, COMMUNITY_POSTS_PAGE_SIZE) : fresh;
      const end = merged.length === fresh.length ? fresh.length < COMMUNITY_POSTS_PAGE_SIZE : reachedEndRef.current;
      setLoadError(false);
      setPosts(merged);
      setReachedEnd(end);
      persist(merged, end);
      void enrich(fresh);
    } catch {
      if (!silent && !postsRef.current?.length) setLoadError(true);
    }
  }, [userId, enrich, persist]);

  useFocusEffect(useCallback(() => {
    void load(false);
    const timer = setInterval(() => { void load(true); }, POLL_MS);
    return () => clearInterval(timer);
  }, [load]));

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load(false);
    setRefreshing(false);
  }, [load]);

  const loadMore = useCallback(async () => {
    const current = postsRef.current;
    if (!current?.length || loadingMore || reachedEnd) return;
    setLoadingMore(true);
    try {
      const older = await fetchCommunityPostsPage(current[current.length - 1].created_at);
      cacheCommunityPosts(older);
      const next = appendOlder(postsRef.current ?? current, older);
      setPosts(next);
      const end = older.length < COMMUNITY_POSTS_PAGE_SIZE;
      setReachedEnd(end);
      persist(next, end);
      void enrich(older);
    } catch {
      // Try again on the next scroll.
    }
    setLoadingMore(false);
  }, [loadingMore, reachedEnd, enrich, persist]);

  const react = useCallback((post: CommunityPost, next: CommunityReactionType | null) => {
    if (!userId) return;
    const key = `post:${post.id}`;
    const previous = myRef.current.get(key) ?? null;
    if (previous === next) return;
    const apply = (value: CommunityReactionType | null, from: CommunityReactionType | null) => {
      setMyReactions((current) => {
        const copy = new Map(current);
        if (value) copy.set(key, value); else copy.delete(key);
        return copy;
      });
      setPosts((list) => (list ? list.map((p) => (p.id === post.id ? { ...p, reaction_summary: applyReaction(p.reaction_summary, from, value) } : p)) : list));
    };
    apply(next, previous);
    inFlight.current += 1;
    queue(key, () => setCommunityReaction(userId, { postId: post.id }, next))
      .catch(() => {
        const shown = myRef.current.get(key) ?? null;
        apply(previous, shown);
        Alert.alert(t('تعذر تحديث التفاعل', 'Could not update reaction'), t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.'));
      })
      .finally(() => { inFlight.current -= 1; });
  }, [userId, queue, t]);

  const deletePost = useCallback(async (post: CommunityPost) => {
    if (!userId) return;
    const before = postsRef.current;
    setPosts((list) => (list ? list.filter((p) => p.id !== post.id) : list));
    try {
      await softDeleteCommunityPost(userId, post.id);
    } catch {
      setPosts(before);
      Alert.alert(t('تعذر حذف المنشور', 'Could not delete the post'), t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.'));
    }
  }, [userId, t]);

  const reportPost = useCallback((post: CommunityPost) => {
    if (!userId) return;
    const send = async (reason: string) => {
      try {
        await reportCommunityContent(userId, { postId: post.id }, reason);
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
  }, [userId, t]);

  const openCompose = useCallback(() => router.push('/community-compose' as never), []);
  const openPost = useCallback((id: string) => router.push({ pathname: '/community-post', params: { id } } as never), []);

  const header = (
    <CommunityHeader
      title={t('المجتمع المهني', 'Professional community')}
      subtitle={t('مساحة خاصة بمعلمي أجيال المعرفة', 'A space for Ajyal teachers')}
      action={role === 'teacher' ? { label: t('منشور', 'Post'), icon: 'plus', onPress: openCompose, testID: 'new-post' } : undefined}
    />
  );

  const teaser = useMemo(() => (
    role === 'teacher' ? (
      <Pressable
        testID="composer-teaser"
        accessibilityRole="button"
        onPress={openCompose}
        style={({ pressed }) => [styles.teaser, { backgroundColor: colors.card, borderColor: colors.border, flexDirection: rowDirection }, pressed && { opacity: 0.8 }]}
      >
        <CommunityAvatar name={profile?.displayName} seed={userId} size={38} />
        <View style={[styles.teaserInput, { backgroundColor: colors.muted }]}>
          <Text style={[styles.teaserText, { color: colors.mutedForeground, writingDirection: direction }]}>{t('شارك خبرتك أو سؤالك مع زملائك...', 'Share your experience or question...')}</Text>
        </View>
      </Pressable>
    ) : null
  ), [role, colors, rowDirection, profile?.displayName, userId, direction, t, openCompose]);

  if (roleResolved && !allowed) {
    return (
      <View style={[styles.root, { backgroundColor: colors.background }]}>
        {header}
        <EmptyState icon="alert-circle" title={t('هذه الصفحة للمعلمين', 'Teachers only')} body={t('المجتمع المهني مخصص لمعلمي المنصة.', 'The professional community is for platform teachers.')} />
      </View>
    );
  }

  const loading = !roleResolved || (posts === null && !loadError);
  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      {header}
      {loading ? (
        <View style={styles.list}>{teaser}<PostSkeleton /><PostSkeleton lines={2} /></View>
      ) : loadError && !posts?.length ? (
        <EmptyState icon="alert-circle" title={t('تعذر تحميل المجتمع', 'Unable to load the community')} body={t('تحقق من اتصالك ثم أعد المحاولة.', 'Check your connection and try again.')} action={t('إعادة المحاولة', 'Try again')} onAction={() => { void refresh(); }} />
      ) : (
        <FlatList
          testID="feed-list"
          data={posts ?? []}
          keyExtractor={(post) => post.id}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 28 }]}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={teaser}
          ListEmptyComponent={<EmptyState icon="users" title={t('لا توجد منشورات بعد', 'No posts yet')} body={t('كن أول من يشارك خبرة أو سؤالاً مع زملائه المعلمين.', 'Be the first to share an experience or a question with fellow teachers.')} />}
          ListFooterComponent={loadingMore ? <ActivityIndicator style={{ marginVertical: 16 }} color={colors.primary} /> : null}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void refresh(); }} tintColor={colors.primary} />}
          onEndReached={() => { void loadMore(); }}
          onEndReachedThreshold={0.6}
          initialNumToRender={6}
          windowSize={7}
          removeClippedSubviews={false}
          renderItem={({ item }) => (
            <CommunityPostCard
              post={item}
              author={item.author_id ? authors.get(item.author_id) : undefined}
              myReaction={myReactions.get(`post:${item.id}`) ?? null}
              isAdmin={role === 'admin'}
              onReact={(next) => react(item, next)}
              onOpen={() => openPost(item.id)}
              onDelete={() => { void deletePost(item); }}
              onReport={() => reportPost(item)}
            />
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  list: { paddingHorizontal: 14, paddingTop: 14 },
  teaser: { alignItems: 'center', gap: 10, borderRadius: 18, borderWidth: 1, padding: 10, marginBottom: 12 },
  teaserInput: { flex: 1, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 11 },
  teaserText: { fontSize: 13, fontFamily: 'Inter_400Regular' },
});
