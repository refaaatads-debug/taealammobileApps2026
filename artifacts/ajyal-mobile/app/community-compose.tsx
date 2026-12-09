import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useAjyal } from '@/hooks/useAjyal';
import { Icon } from '@/components/AjyalUI';
import { CommunityAvatar, CommunityHeader, useRowDirection } from '@/components/CommunityParts';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';
import { createCommunityPost } from '@/lib/community';

export default function CommunityComposeScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { t, direction } = useAppPreferences();
  const rowDirection = useRowDirection();
  const { role, roleResolved, profile } = useAjyal();
  const [anonymous, setAnonymous] = useState(false);
  const [body, setBody] = useState('');
  const [publishing, setPublishing] = useState(false);
  const canPublish = Boolean(body.trim()) && !publishing;
  const title = t('منشور جديد', 'New post');

  const publish = async () => {
    if (!profile?.id || !canPublish) return;
    setPublishing(true);
    try {
      await createCommunityPost(profile.id, body.trim(), anonymous);
      router.back();
    } catch {
      Alert.alert(t('تعذر نشر المنشور', 'Could not publish the post'), t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.'));
      setPublishing(false);
    }
  };

  if (roleResolved && role !== 'teacher') {
    return (
      <View style={[styles.root, { backgroundColor: colors.background }]}>
        <CommunityHeader title={title} />
        <Text style={[styles.guardText, { color: colors.mutedForeground, writingDirection: direction }]}>{t('النشر في المجتمع المهني للمعلمين فقط.', 'Posting in the professional community is for teachers only.')}</Text>
      </View>
    );
  }

  const option = (isAnonymous: boolean, label: string, hint: string, avatar: React.ReactNode) => {
    const selected = anonymous === isAnonymous;
    return (
      <Pressable
        testID={isAnonymous ? 'identity-anonymous' : 'identity-named'}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        onPress={() => setAnonymous(isAnonymous)}
        style={[styles.identity, { flexDirection: rowDirection, backgroundColor: selected ? colors.tealSoft : colors.card, borderColor: selected ? colors.teal : colors.border }]}
      >
        <View style={[styles.radio, { borderColor: selected ? colors.teal : colors.border, backgroundColor: selected ? colors.teal : colors.card }]}>
          {selected ? <Icon name="check" size={12} color="#FFFFFF" /> : null}
        </View>
        <View style={[styles.identityCopy, { alignItems: direction === 'rtl' ? 'flex-end' : 'flex-start' }]}>
          <Text style={[styles.identityTitle, { color: colors.foreground, writingDirection: direction }]}>{label}</Text>
          <Text style={[styles.identityHint, { color: colors.mutedForeground, writingDirection: direction, textAlign: direction === 'rtl' ? 'right' : 'left' }]}>{hint}</Text>
        </View>
        {avatar}
      </Pressable>
    );
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <CommunityHeader
        title={title}
        subtitle={t('شارك زملاءك خبرة أو سؤالاً', 'Share an experience or a question')}
        action={{ label: publishing ? t('جارٍ النشر…', 'Publishing…') : t('نشر', 'Publish'), onPress: () => { void publish(); }, disabled: !canPublish, testID: 'publish-top' }}
      />
      <KeyboardAvoidingView behavior="padding" style={styles.root} keyboardVerticalOffset={0}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <Text style={[styles.label, { color: colors.foreground, writingDirection: direction, textAlign: direction === 'rtl' ? 'right' : 'left' }]}>{t('طريقة النشر', 'Posting as')}</Text>
          {option(false, `${t('باسمي', 'With my name')}${profile?.displayName ? ` — ${profile.displayName}` : ''}`, t('يظهر اسمك للمعلمين أعضاء المجتمع', 'Your name appears to community members'), <CommunityAvatar name={profile?.displayName} seed={profile?.id} size={36} />)}
          {option(true, t('مجهول', 'Anonymous'), t('لن يظهر اسمك للمعلمين. تستطيع الإدارة الاطلاع على هوية الناشر عند الحاجة فقط', 'Your name is hidden from teachers. Only the admin can see the author when needed'), <CommunityAvatar anonymous size={36} />)}
          <View style={[styles.editor, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <TextInput
              testID="post-input"
              multiline
              autoFocus
              value={body}
              onChangeText={setBody}
              maxLength={5000}
              placeholder={t('شارك خبرتك أو سؤالك مع زملائك المعلمين...', 'Share your experience or question with fellow teachers...')}
              placeholderTextColor={colors.mutedForeground}
              style={[styles.input, { color: colors.foreground, textAlign: direction === 'rtl' ? 'right' : 'left', writingDirection: direction }]}
            />
          </View>
          <View style={[styles.note, { flexDirection: rowDirection }]}>
            <Icon name="shield" size={13} color={colors.mutedForeground} />
            <Text style={[styles.noteText, { color: colors.mutedForeground, writingDirection: direction }]}>{t('المنشورات تخضع لإشراف الإدارة حفاظاً على جودة النقاش', 'Posts are moderated by the admin to keep the discussion useful')}</Text>
          </View>
        </ScrollView>
        <View style={[styles.bottomBar, { backgroundColor: colors.card, borderTopColor: colors.border, paddingBottom: insets.bottom + 10 }]}>
          <Pressable
            testID="publish-bottom"
            accessibilityRole="button"
            disabled={!canPublish}
            onPress={() => { void publish(); }}
            style={({ pressed }) => [styles.publish, { backgroundColor: canPublish ? colors.teal : colors.border }, pressed && { opacity: 0.85 }]}
          >
            <Text style={styles.publishText}>{publishing ? t('جارٍ النشر…', 'Publishing…') : t('نشر', 'Publish')}</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { padding: 14, paddingBottom: 24 },
  label: { fontSize: 13.5, fontFamily: 'Inter_700Bold', marginBottom: 10 },
  identity: { alignItems: 'center', gap: 10, borderRadius: 16, borderWidth: 1.5, padding: 12, marginBottom: 10 },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  identityCopy: { flex: 1 },
  identityTitle: { fontSize: 13.5, fontFamily: 'Inter_700Bold' },
  identityHint: { fontSize: 11.5, lineHeight: 18, fontFamily: 'Inter_400Regular', marginTop: 2 },
  editor: { borderRadius: 18, borderWidth: 1, padding: 14, marginTop: 6, minHeight: 170 },
  input: { flex: 1, minHeight: 140, fontSize: 14.5, lineHeight: 26, fontFamily: 'Inter_400Regular', textAlignVertical: 'top' },
  note: { alignItems: 'center', gap: 6, marginTop: 12 },
  noteText: { flex: 1, fontSize: 11.5, lineHeight: 18, fontFamily: 'Inter_400Regular' },
  bottomBar: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingTop: 10 },
  publish: { minHeight: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  publishText: { color: '#FFFFFF', fontSize: 15, fontFamily: 'Inter_700Bold' },
  guardText: { fontSize: 13, fontFamily: 'Inter_400Regular', textAlign: 'center', marginTop: 40 },
});
