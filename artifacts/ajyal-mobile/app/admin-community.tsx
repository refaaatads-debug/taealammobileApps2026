import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAjyal } from '@/hooks/useAjyal';
import { EmptyState, Header, Icon, LoadingBlock, Screen } from '@/components/AjyalUI';
import { CommunityAvatar, communityTimeLabel } from '@/components/CommunityPostCard';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';
import {
  fetchCommunityAuthors,
  fetchCommunityPostsAdmin,
  fetchCommunityReportTarget,
  fetchCommunityReports,
  softDeleteCommunityComment,
  softDeleteCommunityPost,
  updateCommunityReportStatus,
  type CommunityAuthor,
  type CommunityPost,
  type CommunityReport,
} from '@/lib/community';

type AdminTab = 'posts' | 'reports';

export default function AdminCommunityScreen() {
  const colors = useColors();
  const { t, direction, locale } = useAppPreferences();
  const { role, roleResolved, profile } = useAjyal();
  const [tab, setTab] = useState<AdminTab>('posts');
  const [posts, setPosts] = useState<CommunityPost[] | null>(null);
  const [reports, setReports] = useState<CommunityReport[] | null>(null);
  const [reportBodies, setReportBodies] = useState<Record<string, string | null>>({});
  const [authors, setAuthors] = useState<Map<string, CommunityAuthor>>(new Map());
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    if (!profile?.id) return;
    try {
      setLoadError(false);
      const [nextPosts, nextReports, nextAuthors] = await Promise.all([
        fetchCommunityPostsAdmin(),
        fetchCommunityReports(),
        fetchCommunityAuthors(),
      ]);
      setPosts(nextPosts);
      setReports(nextReports);
      setAuthors(nextAuthors);
      const bodies: Record<string, string | null> = {};
      for (const report of nextReports) {
        bodies[report.id] = await fetchCommunityReportTarget(report);
      }
      setReportBodies(bodies);
    } catch {
      setLoadError(true);
    }
  }, [profile?.id]);

  useEffect(() => { void load(); }, [load]);

  const authorName = useCallback((post: CommunityPost) => {
    const author = post.author_id ? authors.get(post.author_id) : undefined;
    return author?.full_name ?? t('معلم', 'Teacher');
  }, [authors, t]);

  const deletePost = useCallback((post: CommunityPost) => {
    if (!profile?.id) return;
    Alert.alert(t('حذف المنشور؟', 'Delete post?'), t('سيُخفى المنشور عن المجتمع.', 'The post will be hidden from the community.'), [
      { text: t('تراجع', 'Go back'), style: 'cancel' },
      {
        text: t('حذف', 'Delete'), style: 'destructive', onPress: () => {
          void (async () => {
            try {
              await softDeleteCommunityPost(profile.id, post.id);
            } catch {
              Alert.alert(t('تعذر حذف المنشور', 'Could not delete the post'), t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.'));
            }
            await load();
          })();
        },
      },
    ]);
  }, [profile?.id, load, t]);

  const handleReport = useCallback((report: CommunityReport, action: 'delete' | 'reviewed' | 'dismissed') => {
    if (!profile?.id) return;
    const run = async () => {
      try {
        if (action === 'delete') {
          if (report.post_id) await softDeleteCommunityPost(profile.id, report.post_id);
          if (report.comment_id) await softDeleteCommunityComment(profile.id, report.comment_id);
          await updateCommunityReportStatus(report.id, 'reviewed');
        } else {
          await updateCommunityReportStatus(report.id, action);
        }
      } catch {
        Alert.alert(t('تعذر تنفيذ الإجراء', 'Could not apply the action'), t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.'));
      }
      await load();
    };
    if (action === 'delete') {
      Alert.alert(t('حذف المحتوى المُبلغ عنه؟', 'Delete reported content?'), t('سيُخفى المحتوى عن المجتمع.', 'The content will be hidden from the community.'), [
        { text: t('تراجع', 'Go back'), style: 'cancel' },
        { text: t('حذف', 'Delete'), style: 'destructive', onPress: () => void run() },
      ]);
    } else {
      void run();
    }
  }, [profile?.id, load, t]);

  const openReports = useMemo(() => (reports ?? []).filter((r) => r.status === 'open'), [reports]);

  return (
    <Screen>
      <Header title={t('المجتمع المهنى — الإدارة', 'Professional community — admin')} onBack={() => router.back()} />
      {roleResolved && role !== 'admin' ? (
        <EmptyState icon="alert-circle" title={t('هذه الصفحة للإدارة', 'Admins only')} body={t('إدارة المجتمع المهنى متاحة للمشرفين فقط.', 'Community moderation is available to admins only.')} />
      ) : !roleResolved || (posts === null && !loadError) ? (
        <LoadingBlock />
      ) : loadError ? (
        <EmptyState icon="alert-circle" title={t('تعذر تحميل البيانات', 'Unable to load data')} body={t('تحقق من اتصالك ثم أعد المحاولة.', 'Check your connection and try again.')} action={t('إعادة المحاولة', 'Try again')} onAction={() => void load()} />
      ) : (
        <>
          <View style={[styles.tabBar, { backgroundColor: colors.muted }]}>
            {(['posts', 'reports'] as AdminTab[]).map((key) => (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityState={{ selected: tab === key }}
                onPress={() => setTab(key)}
                style={[styles.tabButton, tab === key && { backgroundColor: colors.card }]}
              >
                <Text style={[styles.tabText, { color: tab === key ? colors.foreground : colors.mutedForeground }]}>
                  {key === 'posts' ? t('المنشورات', 'Posts') : `${t('البلاغات', 'Reports')} (${openReports.length})`}
                </Text>
              </Pressable>
            ))}
          </View>
          {tab === 'posts' ? (
            posts && posts.length > 0 ? (
              posts.map((post) => (
                <View key={post.id} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
                  <View style={styles.cardHeader}>
                    <Pressable accessibilityRole="button" hitSlop={8} onPress={() => deletePost(post)}>
                      <Icon name="trash-2" size={15} color="#D05A5A" />
                    </Pressable>
                    <View style={styles.cardHeaderCopy}>
                      <View style={styles.nameRow}>
                        {post.is_anonymous ? (
                          <View style={[styles.anonChip, { backgroundColor: '#2A3442' }]}>
                            <Text style={styles.anonChipText}>{t('نُشر كمجهول', 'Posted anonymously')}</Text>
                          </View>
                        ) : null}
                        <Text style={[styles.cardName, { color: colors.foreground }]}>{authorName(post)}</Text>
                      </View>
                      <Text style={[styles.cardTime, { color: colors.mutedForeground }]}>{communityTimeLabel(post.created_at, locale)}</Text>
                    </View>
                    <CommunityAvatar name={authorName(post)} anonymous={post.is_anonymous} size={36} />
                  </View>
                  <Text numberOfLines={3} style={[styles.cardBody, { color: colors.foreground, writingDirection: direction }]}>{post.body}</Text>
                </View>
              ))
            ) : (
              <EmptyState icon="users" title={t('لا توجد منشورات', 'No posts')} body={t('لم يُنشر أي محتوى في المجتمع بعد.', 'Nothing has been posted in the community yet.')} />
            )
          ) : (
            reports && reports.length > 0 ? (
              reports.map((report) => {
                const reporter = authors.get(report.reporter_id);
                const targetBody = reportBodies[report.id];
                return (
                  <View key={report.id} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
                    <View style={styles.cardHeader}>
                      <View style={[styles.statusChip, { backgroundColor: report.status === 'open' ? '#FDF1E3' : colors.tealSoft }]}>
                        <Text style={[styles.statusText, { color: report.status === 'open' ? '#C77E2B' : colors.teal }]}>
                          {report.status === 'open' ? t('مفتوح', 'Open') : report.status === 'reviewed' ? t('تمت المراجعة', 'Reviewed') : t('تم التجاهل', 'Dismissed')}
                        </Text>
                      </View>
                      <View style={styles.cardHeaderCopy}>
                        <Text style={[styles.cardName, { color: colors.foreground, writingDirection: direction }]}>
                          {t('بلاغ من', 'Report by')} {reporter?.full_name ?? t('معلم', 'Teacher')}
                        </Text>
                        <Text style={[styles.cardTime, { color: colors.mutedForeground }]}>{communityTimeLabel(report.created_at, locale)}</Text>
                      </View>
                    </View>
                    <Text style={[styles.reportReason, { color: colors.foreground, writingDirection: direction }]}>{report.reason}</Text>
                    {targetBody ? (
                      <View style={[styles.targetBox, { backgroundColor: colors.muted }]}>
                        <Text numberOfLines={2} style={[styles.targetText, { color: colors.mutedForeground, writingDirection: direction }]}>
                          {(report.post_id ? t('المنشور: ', 'Post: ') : t('التعليق: ', 'Comment: ')) + targetBody}
                        </Text>
                      </View>
                    ) : null}
                    {report.status === 'open' ? (
                      <View style={styles.actionsRow}>
                        <Pressable accessibilityRole="button" onPress={() => handleReport(report, 'dismissed')} style={[styles.actionButton, { borderColor: colors.border }]}>
                          <Text style={[styles.actionText, { color: colors.mutedForeground }]}>{t('تجاهل', 'Dismiss')}</Text>
                        </Pressable>
                        <Pressable accessibilityRole="button" onPress={() => handleReport(report, 'reviewed')} style={[styles.actionButton, { borderColor: colors.border }]}>
                          <Text style={[styles.actionText, { color: colors.teal }]}>{t('تمت المراجعة', 'Mark reviewed')}</Text>
                        </Pressable>
                        <Pressable accessibilityRole="button" onPress={() => handleReport(report, 'delete')} style={[styles.actionButton, { borderColor: '#EACACA', backgroundColor: '#FBEFEF' }]}>
                          <Text style={[styles.actionText, { color: '#D05A5A' }]}>{t('حذف المحتوى', 'Delete content')}</Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                );
              })
            ) : (
              <EmptyState icon="flag" title={t('لا توجد بلاغات', 'No reports')} body={t('لم تصل أي بلاغات حتى الآن.', 'No reports have been filed yet.')} />
            )
          )}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  tabBar: { flexDirection: 'row', borderRadius: 12, padding: 4, marginBottom: 14, gap: 4 },
  tabButton: { flex: 1, borderRadius: 9, paddingVertical: 9, alignItems: 'center' },
  tabText: { fontSize: 12.5, fontFamily: 'Inter_600SemiBold' },
  card: { borderRadius: 18, borderWidth: 1, padding: 14, marginBottom: 12 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
  cardHeaderCopy: { flex: 1, alignItems: 'flex-end' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  anonChip: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  anonChipText: { fontSize: 9.5, color: '#FFFFFF', fontFamily: 'Inter_600SemiBold' },
  cardName: { fontSize: 13, fontFamily: 'Inter_700Bold' },
  cardTime: { fontSize: 10.5, fontFamily: 'Inter_400Regular', marginTop: 2 },
  cardBody: { fontSize: 12.5, lineHeight: 20, fontFamily: 'Inter_400Regular', textAlign: 'right' },
  reportReason: { fontSize: 12.5, lineHeight: 20, fontFamily: 'Inter_400Regular', textAlign: 'right' },
  targetBox: { borderRadius: 10, padding: 10, marginTop: 8 },
  targetText: { fontSize: 11.5, lineHeight: 18, fontFamily: 'Inter_400Regular', textAlign: 'right' },
  statusChip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  statusText: { fontSize: 10.5, fontFamily: 'Inter_600SemiBold' },
  actionsRow: { flexDirection: 'row', gap: 8, marginTop: 12, justifyContent: 'flex-end' },
  actionButton: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7 },
  actionText: { fontSize: 11.5, fontFamily: 'Inter_600SemiBold' },
});
