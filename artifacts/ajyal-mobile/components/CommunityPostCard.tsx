import React, { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';
import { Icon, type IconName } from '@/components/AjyalUI';
import { COMMUNITY_REACTIONS, type CommunityAuthor, type CommunityPost, type CommunityReactionType } from '@/lib/community';

const REACTION_COLORS: Record<CommunityReactionType, string> = {
  like: '#173E8C',
  love: '#EA3E3E',
  useful: '#A77916',
  thanks: '#2E9E79',
};

export function CommunityAvatar({ name, anonymous, tone = 'navy', size = 40 }: { name?: string | null; anonymous?: boolean; tone?: 'navy' | 'teal'; size?: number }) {
  const colors = useColors();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: anonymous ? '#2A3442' : tone === 'teal' ? colors.tealSoft : colors.navySoft, alignItems: 'center', justifyContent: 'center' }}>
      {anonymous
        ? <Icon name="eye-off" size={size * 0.42} color="#FFFFFF" />
        : <Text style={{ fontSize: size * 0.38, fontFamily: 'Inter_700Bold', color: tone === 'teal' ? colors.teal : colors.primary }}>{(name ?? '؟').trim()[0] ?? '؟'}</Text>}
    </View>
  );
}

export function communityTimeLabel(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return 'الآن';
  if (minutes < 60) return `قبل ${minutes} دقيقة`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `قبل ${hours} ساعة`;
  const days = Math.floor(hours / 24);
  if (days < 7) return days === 1 ? 'أمس' : `قبل ${days} أيام`;
  return date.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}

export function CommunityPostCard({
  post,
  authors,
  myReaction,
  isAdmin,
  onToggleReaction,
  onOpenComments,
  onDeleted,
  onReport,
  expandBody = false,
}: {
  post: CommunityPost;
  authors: Map<string, CommunityAuthor>;
  myReaction?: CommunityReactionType | null;
  isAdmin?: boolean;
  onToggleReaction: (type: CommunityReactionType) => void;
  onOpenComments?: () => void;
  onDeleted?: () => void;
  onReport?: () => void;
  expandBody?: boolean;
}) {
  const colors = useColors();
  const { t, direction, locale, formatNumber } = useAppPreferences();
  const [pickerOpen, setPickerOpen] = useState(false);
  const author = post.author_id ? authors.get(post.author_id) : undefined;
  const authorName = post.is_anonymous && !post.author_id ? t('معلم مجهول', 'Anonymous teacher') : (author?.full_name ?? t('معلم', 'Teacher'));
  const totalReactions = Object.values(post.reaction_summary ?? {}).reduce((sum, n) => sum + n, 0);
  const topReactions = COMMUNITY_REACTIONS.filter((r) => (post.reaction_summary ?? {})[r.type] > 0).slice(0, 3);

  const confirmDelete = () => {
    Alert.alert(
      t('حذف المنشور؟', 'Delete post?'),
      t('سيُخفى المنشور عن المجتمع. يبقى محفوظاً لدى الإدارة.', 'The post will be hidden from the community. It stays on record for the admin.'),
      [
        { text: t('تراجع', 'Go back'), style: 'cancel' },
        { text: t('حذف', 'Delete'), style: 'destructive', onPress: () => onDeleted?.() },
      ],
    );
  };

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={styles.headerRow}>
        <View style={styles.headerActions}>
          {(post.is_mine || isAdmin) ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t('حذف المنشور', 'Delete post')} hitSlop={8} onPress={confirmDelete}>
              <Icon name="trash-2" size={16} color={colors.mutedForeground} />
            </Pressable>
          ) : null}
          {!post.is_mine && onReport ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t('إبلاغ', 'Report')} hitSlop={8} onPress={onReport} style={{ marginStart: 10 }}>
              <Icon name="flag" size={15} color={colors.mutedForeground} />
            </Pressable>
          ) : null}
          {post.is_anonymous ? (
            <View style={[styles.anonChip, { backgroundColor: colors.navySoft }]}>
              <Text style={[styles.anonChipText, { color: colors.mutedForeground }]}>{t('مجهول', 'Anonymous')}</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.headerCopy}>
          <Text style={[styles.authorName, { color: colors.foreground, writingDirection: direction }]}>{authorName}</Text>
          <Text style={[styles.postTime, { color: colors.mutedForeground, writingDirection: direction }]}>{communityTimeLabel(post.created_at, locale)}</Text>
        </View>
        <CommunityAvatar name={author?.full_name} anonymous={post.is_anonymous && !post.author_id} />
      </View>
      <Text numberOfLines={expandBody ? undefined : 6} style={[styles.body, { color: colors.foreground, writingDirection: direction }]}>{post.body}</Text>
      <View style={[styles.summaryRow, { borderTopColor: colors.border }]}>
        <Text style={[styles.summaryCount, { color: colors.mutedForeground }]}>{formatNumber(post.comment_count)} {t('تعليقات', 'comments')}</Text>
        <View style={{ flex: 1 }} />
        {totalReactions > 0 ? <Text style={[styles.summaryCount, { color: colors.mutedForeground, marginEnd: 8 }]}>{formatNumber(totalReactions)}</Text> : null}
        <View style={{ flexDirection: 'row' }}>
          {topReactions.map((r, i) => (
            <View key={r.type} style={[styles.reactionChip, { backgroundColor: REACTION_COLORS[r.type], marginStart: i < topReactions.length - 1 ? -6 : 0 }]}>
              <Icon name={r.icon as IconName} size={11} color="#FFFFFF" />
            </View>
          ))}
        </View>
      </View>
      <View style={[styles.actionRow, { borderTopColor: colors.border }]}>
        <Pressable accessibilityRole="button" onPress={onOpenComments} style={styles.actionButton}>
          <Icon name="message-circle" size={16} color={colors.mutedForeground} />
          <Text style={[styles.actionText, { color: colors.mutedForeground }]}>{t('تعليق', 'Comment')}</Text>
        </Pressable>
        <View style={styles.actionButton}>
          {pickerOpen ? (
            <View style={[styles.picker, { backgroundColor: colors.card, borderColor: colors.border }]}>
              {COMMUNITY_REACTIONS.map((r) => (
                <Pressable
                  key={r.type}
                  accessibilityRole="button"
                  accessibilityLabel={t(r.labelAr, r.labelEn)}
                  onPress={() => { setPickerOpen(false); onToggleReaction(r.type); }}
                  style={styles.pickerItem}
                >
                  <View style={[styles.pickerChip, { backgroundColor: REACTION_COLORS[r.type] }]}>
                    <Icon name={r.icon as IconName} size={15} color="#FFFFFF" />
                  </View>
                  <Text style={[styles.pickerLabel, { color: colors.mutedForeground }]}>{t(r.labelAr, r.labelEn)}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('إعجاب', 'Like')}
            onPress={() => onToggleReaction(myReaction ?? 'like')}
            onLongPress={() => setPickerOpen((v) => !v)}
            style={styles.actionButtonInner}
          >
            <Icon name="thumbs-up" size={16} color={myReaction ? colors.primary : colors.mutedForeground} />
            <Text style={[styles.actionText, { color: myReaction ? colors.primary : colors.mutedForeground }]}>
              {myReaction ? t(COMMUNITY_REACTIONS.find((r) => r.type === myReaction)?.labelAr ?? 'إعجاب', 'Liked') : t('إعجاب', 'Like')}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 16, borderWidth: 1, padding: 14, marginBottom: 12 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  headerCopy: { flex: 1, alignItems: 'flex-end' },
  authorName: { fontSize: 14, fontFamily: 'Inter_700Bold' },
  postTime: { fontSize: 11, fontFamily: 'Inter_400Regular', marginTop: 2 },
  anonChip: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, marginStart: 10 },
  anonChipText: { fontSize: 10, fontFamily: 'Inter_600SemiBold' },
  body: { fontSize: 13.5, lineHeight: 23, fontFamily: 'Inter_400Regular', marginTop: 10, textAlign: 'right' },
  summaryRow: { flexDirection: 'row', alignItems: 'center', marginTop: 12, paddingTop: 10, borderTopWidth: 1 },
  summaryCount: { fontSize: 11.5, fontFamily: 'Inter_500Medium' },
  reactionChip: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: '#FFFFFF' },
  actionRow: { flexDirection: 'row', marginTop: 10, paddingTop: 8, borderTopWidth: 1 },
  actionButton: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 6 },
  actionButtonInner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 6 },
  actionText: { fontSize: 12.5, fontFamily: 'Inter_600SemiBold' },
  picker: { position: 'absolute', bottom: 38, alignSelf: 'center', flexDirection: 'row', borderRadius: 999, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 8, gap: 12, zIndex: 10, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 4 },
  pickerItem: { alignItems: 'center', gap: 3 },
  pickerChip: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  pickerLabel: { fontSize: 9.5, fontFamily: 'Inter_500Medium' },
});
