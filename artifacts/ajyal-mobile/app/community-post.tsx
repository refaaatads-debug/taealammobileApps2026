import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useAjyal } from '@/hooks/useAjyal';
import { EmptyState, Icon } from '@/components/AjyalUI';
import { CommunityCommentBubble, CommunityPostCard } from '@/components/CommunityPostCard';
import { CommentSkeleton, CommunityHeader, PostSkeleton, ReactionPicker, useRowDirection } from '@/components/CommunityParts';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';
import {
  COMMUNITY_COMMENTS_PAGE_SIZE,
  createCommunityComment,
  fetchCommunityAuthorsByIds,
  fetchCommunityCommentsPage,
  fetchCommunityPost,
  fetchMyReactionsFor,
  getCachedCommunityAuthors,
  getCachedCommunityPost,
  reportCommunityContent,
  setCommunityReaction,
  softDeleteCommunityComment,
  softDeleteCommunityPost,
  type CommunityAuthor,
  type CommunityComment,
  type CommunityPost,
  type CommunityReactionType,
} from '@/lib/community';
import { applyReaction, createKeyedQueue, isLocalId, makeLocalId, mergeLatestComments } from '@/lib/communityReactions';

const POLL_MS = 45_000;

export default function CommunityPostScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { t, direction, formatNumber } = useAppPreferences();
  const rowDirection = useRowDirection();
  const { role, roleResolved, profile } = useAjyal();
  const params = useLocalSearchParams<{ id?: string }>();
  const postId = typeof params.id === 'string' ? params.id : '';
  const userId = profile?.id ?? null;
  const allowed = role === 'teacher' || role === 'admin';

  const [post, setPost] = useState<CommunityPost | null>(() => getCachedCommunityPost(postId));
  const [postMissing, setPostMissing] = useState(false);
  const [comments, setComments] = useState<CommunityComment[] | null>(null);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [authors, setAuthors] = useState<Map<string, CommunityAuthor>>(() => getCachedCommunityAuthors());
  const [myReactions, setMyReactions] = useState<Map<string, CommunityReactionType>>(new Map());
  const [loadError, setLoadError] = useState(false);
  const [draft, setDraft] = useState('');
  const [anonymousComment, setAnonymousComment] = useState(false);
  const [sending, setSending] = useState(false);

  const listRef = useRef<FlatList<CommunityComment>>(null);
  const commentsRef = useRef<CommunityComment[] | null>(null);
  const myRef = useRef(myReactions);
  const inFlight = useRef(0);
  const queue = useRef(createKeyedQueue()).current;
  commentsRef.current = comments;
  myRef.current = myReactions;

  const enrich = useCallback(async (postRow: CommunityPost | null, list: CommunityComment[]) => {
    if (!userId) return;
    const real = list.filter((c) => !isLocalId(c.id));
    const ids = [postRow?.author_id, ...real.map((c) => c.author_id)];
    try {
      const [nextAuthors, mine] = await Promise.all([
        fetchCommunityAuthorsByIds(ids),
        fetchMyReactionsFor(userId, { postIds: postRow ? [postRow.id] : [], commentIds: real.map((c) => c.id) }),
      ]);
      setAuthors(nextAuthors);
      setMyReactions((current) => {
        const merged = new Map(current);
        if (postRow) {
          const key = `post:${postRow.id}`;
          const value = mine.get(key);
          if (value) merged.set(key, value); else merged.delete(key);
        }
        real.forEach((c) => {
          const key = `comment:${c.id}`;
          const value = mine.get(key);
          if (value) merged.set(key, value); else merged.delete(key);
        });
        return merged;
      });
    } catch {
      // Names fill in on the next refresh.
    }
  }, [userId]);

  const loadPost = useCallback(async () => {
    if (!postId) return;
    try {
      const row = await fetchCommunityPost(postId);
      if (!row) { setPostMissing(true); return; }
      setPost((current) => (inFlight.current > 0 && current ? current : row));
      void enrich(row, []);
    } catch {
      setLoadError(true);
    }
  }, [postId, enrich]);

  const loadComments = useCallback(async (silent: boolean) => {
    if (!postId) return;
    if (silent && inFlight.current > 0) return;
    try {
      const latest = await fetchCommunityCommentsPage(postId, null);
      setLoadError(false);
      const next = commentsRef.current ? mergeLatestComments(commentsRef.current, latest, COMMUNITY_COMMENTS_PAGE_SIZE) : latest;
      setComments(next);
      if (!commentsRef.current) setHasOlder(latest.length >= COMMUNITY_COMMENTS_PAGE_SIZE);
      void enrich(null, latest);
    } catch {
      if (!silent && !commentsRef.current) setLoadError(true);
    }
  }, [postId, enrich]);

  // Post and comments load independently.
  useEffect(() => { void loadPost(); }, [loadPost]);
  useFocusEffect(useCallback(() => {
    void loadComments(false);
    const timer = setInterval(() => { void loadComments(true); }, POLL_MS);
    return () => clearInterval(timer);
  }, [loadComments]));

  const loadOlder = useCallback(async () => {
    const current = commentsRef.current;
    if (!current?.length || loadingOlder) return;
    const oldest = current.find((c) => !isLocalId(c.id));
    if (!oldest) return;
    setLoadingOlder(true);
    try {
      const older = await fetchCommunityCommentsPage(postId, oldest.created_at);
      setComments((list) => {
        const ids = new Set((list ?? []).map((c) => c.id));
        return [...older.filter((c) => !ids.has(c.id)), ...(list ?? [])];
      });
      setHasOlder(older.length >= COMMUNITY_COMMENTS_PAGE_SIZE);
      void enrich(null, older);
    } catch {
      Alert.alert(t('تعذر تحميل التعليقات', 'Could not load comments'), t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.'));
    }
    setLoadingOlder(false);
  }, [postId, loadingOlder, enrich, t]);

  const reactTo = useCallback((kind: 'post' | 'comment', id: string, next: CommunityReactionType | null) => {
    if (!userId) return;
    const key = `${kind}:${id}`;
    const previous = myRef.current.get(key) ?? null;
    if (previous === next) return;
    const apply = (value: CommunityReactionType | null, from: CommunityReactionType | null) => {
      setMyReactions((current) => {
        const copy = new Map(current);
        if (value) copy.set(key, value); else copy.delete(key);
        return copy;
      });
      if (kind === 'post') {
        setPost((p) => (p && p.id === id ? { ...p, reaction_summary: applyReaction(p.reaction_summary, from, value) } : p));
      } else {
        setComments((list) => (list ? list.map((c) => (c.id === id ? { ...c, reaction_summary: applyReaction(c.reaction_summary, from, value) } : c)) : list));
      }
    };
    apply(next, previous);
    inFlight.current += 1;
    queue(key, () => setCommunityReaction(userId, kind === 'post' ? { postId: id } : { commentId: id }, next))
      .catch(() => {
        apply(previous, myRef.current.get(key) ?? null);
        Alert.alert(t('تعذر تحديث التفاعل', 'Could not update reaction'), t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.'));
      })
      .finally(() => { inFlight.current -= 1; });
  }, [userId, queue, t]);

  const deletePost = useCallback(async () => {
    if (!userId || !post) return;
    try {
      await softDeleteCommunityPost(userId, post.id);
      router.back();
    } catch {
      Alert.alert(t('تعذر حذف المنشور', 'Could not delete the post'), t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.'));
    }
  }, [userId, post, t]);

  const reportPost = useCallback(() => {
    if (!userId || !post) return;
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
  }, [userId, post, t]);

  const deleteComment = useCallback((comment: CommunityComment) => {
    if (!userId) return;
    Alert.alert(t('حذف التعليق؟', 'Delete comment?'), t('سيُخفى التعليق عن المجتمع.', 'The comment will be hidden from the community.'), [
      { text: t('تراجع', 'Go back'), style: 'cancel' },
      {
        text: t('حذف', 'Delete'),
        style: 'destructive',
        onPress: () => {
          const before = commentsRef.current;
          setComments((list) => (list ? list.filter((c) => c.id !== comment.id) : list));
          setPost((p) => (p ? { ...p, comment_count: Math.max(0, p.comment_count - 1) } : p));
          softDeleteCommunityComment(userId, comment.id).catch(() => {
            setComments(before);
            setPost((p) => (p ? { ...p, comment_count: p.comment_count + 1 } : p));
            Alert.alert(t('تعذر حذف التعليق', 'Could not delete the comment'), t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.'));
          });
        },
      },
    ]);
  }, [userId, t]);

  const sendComment = useCallback(async () => {
    if (!userId || !postId || sending) return;
    const text = draft.trim();
    if (!text) return;
    const anonymous = anonymousComment;
    const localId = makeLocalId();
    const optimistic: CommunityComment = {
      id: localId,
      post_id: postId,
      author_id: userId,
      body: text,
      is_anonymous: anonymous,
      created_at: new Date().toISOString(),
      is_mine: true,
      reaction_summary: {},
    };
    setSending(true);
    setDraft('');
    setAnonymousComment(false);
    setComments((list) => [...(list ?? []), optimistic]);
    setPost((p) => (p ? { ...p, comment_count: p.comment_count + 1 } : p));
    setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 60);
    inFlight.current += 1;
    try {
      await createCommunityComment(userId, postId, text, anonymous);
      const latest = await fetchCommunityCommentsPage(postId, null);
      // One state update: the pending comment is replaced by the server rows.
      setComments((list) => mergeLatestComments((list ?? []).filter((c) => c.id !== localId), latest, COMMUNITY_COMMENTS_PAGE_SIZE));
      void loadPost();
    } catch {
      setComments((list) => (list ? list.filter((c) => c.id !== localId) : list));
      setPost((p) => (p ? { ...p, comment_count: Math.max(0, p.comment_count - 1) } : p));
      setDraft(text);
      setAnonymousComment(anonymous);
      Alert.alert(t('تعذر إرسال التعليق', 'Could not send the comment'), t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.'));
    } finally {
      inFlight.current -= 1;
      setSending(false);
    }
  }, [userId, postId, sending, draft, anonymousComment, loadPost, t]);

  const title = t('المنشور', 'Post');
  if (roleResolved && !allowed) {
    return (
      <View style={[styles.root, { backgroundColor: colors.background }]}>
        <CommunityHeader title={title} />
        <EmptyState icon="alert-circle" title={t('هذه الصفحة للمعلمين', 'Teachers only')} body={t('المجتمع المهني مخصص لمعلمي المنصة.', 'The professional community is for platform teachers.')} />
      </View>
    );
  }
  if (postMissing) {
    return (
      <View style={[styles.root, { backgroundColor: colors.background }]}>
        <CommunityHeader title={title} />
        <EmptyState icon="inbox" title={t('المنشور غير متاح', 'Post unavailable')} body={t('ربما حُذف هذا المنشور.', 'This post may have been deleted.')} />
      </View>
    );
  }

  const postReaction = post ? myReactions.get(`post:${post.id}`) ?? null : null;
  const count = post?.comment_count ?? comments?.length ?? 0;

  const listHeader = (
    <View>
      {post ? (
        <>
          <CommunityPostCard
            variant="detail"
            post={post}
            author={post.author_id ? authors.get(post.author_id) : undefined}
            myReaction={postReaction}
            isAdmin={role === 'admin'}
            onReact={(next) => reactTo('post', post.id, next)}
            onDelete={() => { void deletePost(); }}
            onReport={reportPost}
          />
          <ReactionPicker current={postReaction} onPick={(type) => reactTo('post', post.id, type === postReaction ? null : type)} style={styles.reactionRow} />
        </>
      ) : loadError ? null : <PostSkeleton />}
      <View style={[styles.sectionRow, { flexDirection: rowDirection }]}>
        <Text style={[styles.sectionTitle, { color: colors.foreground, writingDirection: direction }]}>{t('التعليقات', 'Comments')}</Text>
        <View style={[styles.countPill, { backgroundColor: colors.navySoft }]}>
          <Text style={[styles.countText, { color: colors.primary }]}>{formatNumber(count)}</Text>
        </View>
      </View>
      {hasOlder ? (
        <Pressable accessibilityRole="button" onPress={() => { void loadOlder(); }} style={[styles.olderButton, { borderColor: colors.border, backgroundColor: colors.card }]}>
          {loadingOlder ? <ActivityIndicator color={colors.primary} /> : <Text style={[styles.olderText, { color: colors.primary }]}>{t('عرض التعليقات الأقدم', 'Show older comments')}</Text>}
        </Pressable>
      ) : null}
    </View>
  );

  const canSend = Boolean(draft.trim()) && !sending;
  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <CommunityHeader title={title} subtitle={t('نقاش المعلمين', 'Teachers discussion')} />
      <KeyboardAvoidingView behavior="padding" style={styles.root} keyboardVerticalOffset={0}>
        {loadError && !post ? (
          <EmptyState icon="alert-circle" title={t('تعذر تحميل المنشور', 'Unable to load the post')} body={t('تحقق من اتصالك ثم أعد المحاولة.', 'Check your connection and try again.')} action={t('إعادة المحاولة', 'Try again')} onAction={() => { setLoadError(false); void loadPost(); void loadComments(false); }} />
        ) : (
          <FlatList
            ref={listRef}
            testID="comments-list"
            data={comments ?? []}
            keyExtractor={(c) => c.id}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.list}
            ListHeaderComponent={listHeader}
            ListEmptyComponent={comments === null ? <View><CommentSkeleton /><CommentSkeleton height={48} /></View> : (
              <Text style={[styles.noComments, { color: colors.mutedForeground, writingDirection: direction }]}>{t('لا توجد تعليقات بعد. ابدأ النقاش.', 'No comments yet. Start the discussion.')}</Text>
            )}
            renderItem={({ item }) => (
              <CommunityCommentBubble
                comment={item}
                author={item.author_id ? authors.get(item.author_id) : undefined}
                myReaction={myReactions.get(`comment:${item.id}`) ?? null}
                isAdmin={role === 'admin'}
                onReact={(next) => reactTo('comment', item.id, next)}
                onDelete={() => deleteComment(item)}
              />
            )}
          />
        )}
        <View style={[styles.inputBar, { backgroundColor: colors.card, borderTopColor: colors.border, paddingBottom: insets.bottom + 10 }]}>
          <View style={[styles.anonRow, { flexDirection: rowDirection }]}>
            <Switch value={anonymousComment} onValueChange={setAnonymousComment} trackColor={{ true: colors.teal, false: colors.border }} />
            <Text style={[styles.anonLabel, { color: colors.mutedForeground, writingDirection: direction }]}>{t('التعليق كمجهول', 'Comment anonymously')}</Text>
          </View>
          <View style={[styles.inputRow, { flexDirection: rowDirection }]}>
            <TextInput
              testID="comment-input"
              value={draft}
              onChangeText={setDraft}
              multiline
              maxLength={2000}
              placeholder={t('اكتب تعليقاً...', 'Write a comment...')}
              placeholderTextColor={colors.mutedForeground}
              style={[styles.input, { backgroundColor: colors.muted, color: colors.foreground, textAlign: direction === 'rtl' ? 'right' : 'left', writingDirection: direction }]}
            />
            <Pressable
              testID="send-comment"
              accessibilityRole="button"
              accessibilityLabel={t('إرسال', 'Send')}
              disabled={!canSend}
              onPress={() => { void sendComment(); }}
              style={({ pressed }) => [styles.sendButton, { backgroundColor: canSend ? colors.teal : colors.border }, pressed && { opacity: 0.8 }]}
            >
              <Icon name="send" size={18} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  list: { paddingHorizontal: 14, paddingTop: 14, paddingBottom: 12 },
  reactionRow: { marginBottom: 14 },
  sectionRow: { alignItems: 'center', gap: 8, marginBottom: 12 },
  sectionTitle: { fontSize: 15, fontFamily: 'Inter_700Bold' },
  countPill: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 1 },
  countText: { fontSize: 12, fontFamily: 'Inter_700Bold' },
  olderButton: { borderWidth: 1, borderRadius: 12, minHeight: 40, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  olderText: { fontSize: 12.5, fontFamily: 'Inter_600SemiBold' },
  noComments: { textAlign: 'center', fontSize: 13, fontFamily: 'Inter_400Regular', marginVertical: 24 },
  inputBar: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingTop: 8 },
  anonRow: { alignItems: 'center', gap: 8, marginBottom: 6 },
  anonLabel: { fontSize: 12, fontFamily: 'Inter_500Medium' },
  inputRow: { alignItems: 'flex-end', gap: 8 },
  input: { flex: 1, minHeight: 42, maxHeight: 120, borderRadius: 21, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10, fontSize: 14, fontFamily: 'Inter_400Regular' },
  sendButton: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
});
