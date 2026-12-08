import React, { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';
import { Icon } from '@/components/AjyalUI';
import {
  CommunityAvatar,
  ReactionPicker,
  ReactionStack,
  reactionTotalLabel,
  useRowDirection,
} from '@/components/CommunityParts';
import type { CommunityAuthor, CommunityComment, CommunityPost } from '@/lib/community';
import {
  communityTimeLabel,
  isLocalId,
  reactionMeta,
  totalReactions,
  type CommunityReactionType,
} from '@/lib/communityReactions';

// Kept for older imports.
export { CommunityAvatar, communityTimeLabel };

const PICKER_AUTO_CLOSE_MS = 7000;

function usePickerState() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(() => setOpen(false), PICKER_AUTO_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [open]);
  return { open, toggle: () => setOpen((v) => !v), close: () => setOpen(false) };
}

/** Reaction button: tap = like / remove, long press = the six reactions. */
function ReactionButton({
  myReaction,
  onTap,
  onLongPress,
  compact = false,
}: {
  myReaction: CommunityReactionType | null;
  onTap: () => void;
  onLongPress: () => void;
  compact?: boolean;
}) {
  const colors = useColors();
  const { t } = useAppPreferences();
  const meta = myReaction ? reactionMeta(myReaction) : null;
  return (
    <Pressable
      testID="reaction-button"
      accessibilityRole="button"
      accessibilityLabel={meta ? t(meta.labelAr, meta.labelEn) : t('أعجبني', 'Like')}
      onPress={onTap}
      onLongPress={onLongPress}
      delayLongPress={280}
      hitSlop={compact ? 8 : 0}
      style={({ pressed }) => [compact ? styles.metaButton : styles.actionButton, pressed && { opacity: 0.7 }]}
    >
      {meta && !compact ? <Text style={styles.actionEmoji}>{meta.emoji}</Text> : null}
      {!meta && !compact ? <Icon name="thumbs-up" size={17} color={colors.mutedForeground} /> : null}
      <Text
        style={[
          compact ? styles.metaText : styles.actionText,
          { color: meta ? meta.color : colors.mutedForeground },
        ]}
      >
        {meta ? t(meta.labelAr, meta.labelEn) : t('أعجبني', 'Like')}
      </Text>
    </Pressable>
  );
}

export function CommunityPostCard({
  post,
  author,
  myReaction,
  isAdmin,
  variant = 'feed',
  onReact,
  onOpen,
  onDelete,
  onReport,
}: {
  post: CommunityPost;
  author?: CommunityAuthor;
  myReaction: CommunityReactionType | null;
  isAdmin?: boolean;
  variant?: 'feed' | 'detail';
  onReact: (next: CommunityReactionType | null) => void;
  onOpen?: () => void;
  onDelete?: () => void;
  onReport?: () => void;
}) {
  const colors = useColors();
  const { t, direction, locale, formatNumber } = useAppPreferences();
  const isRTL = direction === 'rtl';
  const rowDirection = useRowDirection();
  const picker = usePickerState();
  const anonymous = post.is_anonymous && !post.author_id;
  const authorName = anonymous ? t('معلم مجهول', 'Anonymous teacher') : (author?.full_name ?? t('معلم', 'Teacher'));
  const reactions = totalReactions(post.reaction_summary);
  const showStats = reactions > 0 || post.comment_count > 0;
  const canDelete = post.is_mine || isAdmin;
  const canReport = !post.is_mine && Boolean(onReport);

  const confirmDelete = () => {
    Alert.alert(
      t('حذف المنشور؟', 'Delete post?'),
      t('سيُخفى المنشور عن المجتمع. يبقى محفوظاً لدى الإدارة.', 'The post will be hidden from the community. It stays on record for the admin.'),
      [
        { text: t('تراجع', 'Go back'), style: 'cancel' },
        { text: t('حذف', 'Delete'), style: 'destructive', onPress: () => onDelete?.() },
      ],
    );
  };
  const openMenu = () => {
    const buttons: Array<{ text: string; style?: 'cancel' | 'destructive'; onPress?: () => void }> = [];
    if (canDelete) buttons.push({ text: t('حذف المنشور', 'Delete post'), style: 'destructive', onPress: confirmDelete });
    if (canReport) buttons.push({ text: t('إبلاغ', 'Report'), onPress: () => onReport?.() });
    buttons.push({ text: t('إلغاء', 'Cancel'), style: 'cancel' });
    Alert.alert(t('خيارات المنشور', 'Post options'), undefined, buttons);
  };

  return (
    <View testID={`post-${post.id}`} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={[styles.topRow, { flexDirection: rowDirection }]}>
        {canDelete || canReport ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t('خيارات', 'Options')} hitSlop={10} onPress={openMenu} style={styles.menu}>
            <Icon name="more-horizontal" size={20} color={colors.mutedForeground} />
          </Pressable>
        ) : null}
        <View style={[styles.nameBlock, { alignItems: isRTL ? 'flex-end' : 'flex-start' }]}>
          <View style={[styles.nameLine, { flexDirection: rowDirection }]}>
            {anonymous ? (
              <View style={[styles.chip, { backgroundColor: colors.muted }]}><Text style={[styles.chipText, { color: colors.mutedForeground }]}>{t('مجهول', 'Anonymous')}</Text></View>
            ) : null}
            {post.is_mine ? (
              <View style={[styles.chip, { backgroundColor: colors.tealSoft }]}><Text style={[styles.chipText, { color: colors.accentForeground }]}>{t('منشورك', 'Your post')}</Text></View>
            ) : null}
            <Text style={[styles.name, { color: colors.foreground, writingDirection: direction }]} numberOfLines={1}>{authorName}</Text>
          </View>
          <Text style={[styles.time, { color: colors.mutedForeground, writingDirection: direction }]}>{communityTimeLabel(post.created_at, locale)}</Text>
        </View>
        <CommunityAvatar name={author?.full_name} anonymous={anonymous} seed={post.author_id} />
      </View>

      <Pressable disabled={!onOpen} onPress={onOpen} accessibilityRole={onOpen ? 'button' : undefined}>
        <Text
          numberOfLines={variant === 'feed' ? 8 : undefined}
          style={[styles.body, { color: colors.foreground, writingDirection: direction, textAlign: isRTL ? 'right' : 'left' }]}
        >
          {post.body}
        </Text>
      </Pressable>

      {showStats ? (
        <View style={[styles.stats, { borderTopColor: colors.border, flexDirection: rowDirection }]}>
          {post.comment_count > 0 ? (
            <Text style={[styles.statText, { color: colors.mutedForeground }]}>
              {formatNumber(post.comment_count)} {post.comment_count === 1 ? t('تعليق', 'comment') : t('تعليقات', 'comments')}
            </Text>
          ) : null}
          <View style={{ flex: 1 }} />
          {reactions > 0 ? <Text style={[styles.statText, { color: colors.mutedForeground }]}>{reactionTotalLabel(post.reaction_summary, formatNumber)}</Text> : null}
          <ReactionStack summary={post.reaction_summary} />
        </View>
      ) : null}

      {variant === 'feed' ? (
        <View style={[styles.actions, { borderTopColor: colors.border, flexDirection: rowDirection }]}>
          <Pressable testID="comment-button" accessibilityRole="button" onPress={onOpen} style={({ pressed }) => [styles.actionButton, pressed && { opacity: 0.7 }]}>
            <Icon name="message-circle" size={17} color={colors.mutedForeground} />
            <Text style={[styles.actionText, { color: colors.mutedForeground }]}>{t('تعليق', 'Comment')}</Text>
          </Pressable>
          <ReactionButton
            myReaction={myReaction}
            onTap={() => onReact(myReaction ? null : 'like')}
            onLongPress={picker.toggle}
          />
          {picker.open ? (
            <ReactionPicker
              compact
              current={myReaction}
              onPick={(type) => { picker.close(); onReact(type === myReaction ? null : type); }}
              style={[styles.popover, isRTL ? { right: 6 } : { left: 6 }]}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export function CommunityCommentBubble({
  comment,
  author,
  myReaction,
  isAdmin,
  onReact,
  onDelete,
}: {
  comment: CommunityComment;
  author?: CommunityAuthor;
  myReaction: CommunityReactionType | null;
  isAdmin?: boolean;
  onReact: (next: CommunityReactionType | null) => void;
  onDelete: () => void;
}) {
  const colors = useColors();
  const { t, direction, locale, formatNumber } = useAppPreferences();
  const isRTL = direction === 'rtl';
  const rowDirection = useRowDirection();
  const picker = usePickerState();
  const pending = isLocalId(comment.id);
  const anonymous = comment.is_anonymous && !comment.author_id;
  const mine = comment.is_mine;
  const name = mine ? t('أنت', 'You') : anonymous ? t('معلم مجهول', 'Anonymous teacher') : (author?.full_name ?? t('معلم', 'Teacher'));
  const reactions = totalReactions(comment.reaction_summary);
  return (
    <View testID={`comment-${comment.id}`} style={[styles.commentRow, { flexDirection: rowDirection }, pending && { opacity: 0.65 }]}>
      <View
        style={[
          styles.bubble,
          isRTL ? { borderTopRightRadius: 4 } : { borderTopLeftRadius: 4 },
          { backgroundColor: mine ? colors.tealSoft : colors.card, borderColor: mine ? '#CFE9DE' : colors.border },
        ]}
      >
        <View style={[styles.nameLine, { flexDirection: rowDirection, justifyContent: 'flex-end' }]}>
          <Text style={[styles.commentTime, { color: colors.mutedForeground }]}>{pending ? t('جارٍ الإرسال…', 'Sending…') : communityTimeLabel(comment.created_at, locale)}</Text>
          <Text style={[styles.commentName, { color: colors.foreground, writingDirection: direction }]} numberOfLines={1}>{name}</Text>
        </View>
        <Text style={[styles.commentBody, { color: colors.foreground, writingDirection: direction, textAlign: isRTL ? 'right' : 'left' }]}>{comment.body}</Text>
        {!pending ? (
          <View style={[styles.metaRow, { flexDirection: rowDirection }]}>
            {reactions > 0 ? (
              <View style={[styles.miniChip, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <ReactionStack summary={comment.reaction_summary} size={16} max={2} />
                <Text style={[styles.miniCount, { color: colors.mutedForeground }]}>{formatNumber(reactions)}</Text>
              </View>
            ) : null}
            {mine || isAdmin ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t('حذف التعليق', 'Delete comment')} hitSlop={8} onPress={onDelete} style={styles.metaButton}>
                <Text style={[styles.metaText, { color: colors.mutedForeground }]}>{t('حذف', 'Delete')}</Text>
              </Pressable>
            ) : null}
            <ReactionButton
              compact
              myReaction={myReaction}
              onTap={() => onReact(myReaction ? null : 'like')}
              onLongPress={picker.toggle}
            />
          </View>
        ) : null}
        {picker.open ? (
          <ReactionPicker
            compact
            current={myReaction}
            onPick={(type) => { picker.close(); onReact(type === myReaction ? null : type); }}
            style={styles.inlinePicker}
          />
        ) : null}
      </View>
      <CommunityAvatar name={author?.full_name} anonymous={anonymous} seed={comment.author_id} size={34} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 18, borderWidth: 1, paddingHorizontal: 14, paddingTop: 14, paddingBottom: 4, marginBottom: 10, shadowColor: '#173E8C', shadowOpacity: 0.05, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  topRow: { alignItems: 'center', gap: 10 },
  menu: { padding: 4 },
  nameBlock: { flex: 1 },
  nameLine: { alignItems: 'center', gap: 6 },
  name: { fontSize: 14.5, lineHeight: 22, fontFamily: 'Inter_700Bold', flexShrink: 1 },
  time: { fontSize: 11.5, lineHeight: 17, fontFamily: 'Inter_400Regular' },
  chip: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 1 },
  chipText: { fontSize: 10.5, lineHeight: 16, fontFamily: 'Inter_600SemiBold' },
  body: { fontSize: 14.5, lineHeight: 27, fontFamily: 'Inter_400Regular', marginTop: 10, marginBottom: 10 },
  stats: { alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth },
  statText: { fontSize: 12, fontFamily: 'Inter_500Medium' },
  actions: { borderTopWidth: StyleSheet.hairlineWidth, marginHorizontal: -8, paddingVertical: 2, position: 'relative' },
  actionButton: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingVertical: 10, borderRadius: 12 },
  actionText: { fontSize: 13, fontFamily: 'Inter_600SemiBold' },
  actionEmoji: { fontSize: 17, lineHeight: 22 },
  popover: { position: 'absolute', bottom: 48, zIndex: 20 },
  commentRow: { alignItems: 'flex-start', gap: 9, marginBottom: 10 },
  bubble: { flex: 1, borderRadius: 16, borderWidth: 1, paddingHorizontal: 12, paddingTop: 9, paddingBottom: 8 },
  commentName: { fontSize: 13, lineHeight: 20, fontFamily: 'Inter_700Bold', flexShrink: 1 },
  commentTime: { fontSize: 11, lineHeight: 16, fontFamily: 'Inter_400Regular' },
  commentBody: { fontSize: 13.5, lineHeight: 24, fontFamily: 'Inter_400Regular', marginTop: 2 },
  metaRow: { alignItems: 'center', gap: 14, marginTop: 6 },
  metaButton: { paddingVertical: 2 },
  metaText: { fontSize: 11.5, lineHeight: 17, fontFamily: 'Inter_600SemiBold' },
  miniChip: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 999, borderWidth: 1, paddingHorizontal: 6, paddingVertical: 1 },
  miniCount: { fontSize: 11, fontFamily: 'Inter_600SemiBold' },
  inlinePicker: { alignSelf: 'center', marginTop: 8 },
});
