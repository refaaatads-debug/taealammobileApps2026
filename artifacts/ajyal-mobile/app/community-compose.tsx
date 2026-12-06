import React, { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAjyal } from '@/hooks/useAjyal';
import { Header, Icon, Screen } from '@/components/AjyalUI';
import { CommunityAvatar } from '@/components/CommunityPostCard';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';
import { createCommunityPost } from '@/lib/community';

export default function CommunityComposeScreen() {
  const colors = useColors();
  const { t, direction } = useAppPreferences();
  const { role, roleResolved, profile } = useAjyal();
  const [anonymous, setAnonymous] = useState(false);
  const [body, setBody] = useState('');
  const [publishing, setPublishing] = useState(false);

  const publish = async () => {
    if (!profile?.id || publishing) return;
    const text = body.trim();
    if (!text) return;
    setPublishing(true);
    try {
      await createCommunityPost(profile.id, text, anonymous);
      router.back();
    } catch {
      Alert.alert(t('تعذر نشر المنشور', 'Could not publish the post'), t('تحقق من الاتصال ثم حاول مرة أخرى.', 'Check your connection and try again.'));
      setPublishing(false);
    }
  };

  if (roleResolved && role !== 'teacher') {
    return (
      <Screen>
        <Header title={t('منشور جديد', 'New post')} onBack={() => router.back()} />
        <Text style={[styles.guardText, { color: colors.mutedForeground, writingDirection: direction }]}>{t('النشر في المجتمع المهنى للمعلمين فقط.', 'Posting in the professional community is for teachers only.')}</Text>
      </Screen>
    );
  }

  return (
    <Screen>
      <Header title={t('منشور جديد', 'New post')} onBack={() => router.back()} />
      <Text style={[styles.sectionLabel, { color: colors.foreground, writingDirection: direction }]}>{t('طريقة النشر', 'Posting as')}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: !anonymous }}
        onPress={() => setAnonymous(false)}
        style={[styles.identityOption, { backgroundColor: !anonymous ? colors.tealSoft : colors.card, borderColor: !anonymous ? colors.teal : colors.border }]}
      >
        <View style={[styles.radio, { borderColor: !anonymous ? colors.teal : colors.border, backgroundColor: !anonymous ? colors.teal : colors.card }]}>
          {!anonymous ? <Icon name="check" size={12} color="#FFFFFF" /> : null}
        </View>
        <View style={styles.identityCopy}>
          <Text style={[styles.identityTitle, { color: colors.foreground, writingDirection: direction }]}>{t('باسمي', 'With my name')}{profile?.displayName ? ` — ${profile.displayName}` : ''}</Text>
          <Text style={[styles.identityBody, { color: colors.mutedForeground, writingDirection: direction }]}>{t('يظهر اسمك وحرف اسمك للمعلمين أعضاء المجتمع', 'Your name and initial appear to community members')}</Text>
        </View>
        <CommunityAvatar name={profile?.displayName} size={34} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: anonymous }}
        onPress={() => setAnonymous(true)}
        style={[styles.identityOption, { backgroundColor: anonymous ? colors.tealSoft : colors.card, borderColor: anonymous ? colors.teal : colors.border }]}
      >
        <View style={[styles.radio, { borderColor: anonymous ? colors.teal : colors.border, backgroundColor: anonymous ? colors.teal : colors.card }]}>
          {anonymous ? <Icon name="check" size={12} color="#FFFFFF" /> : null}
        </View>
        <View style={styles.identityCopy}>
          <Text style={[styles.identityTitle, { color: colors.foreground, writingDirection: direction }]}>{t('مجهول', 'Anonymous')}</Text>
          <Text style={[styles.identityBody, { color: colors.mutedForeground, writingDirection: direction }]}>{t('لن يظهر اسمك للمعلمين — تستطيع الإدارة الاطلاع على هوية الناشر عند الحاجة فقط', 'Your name is hidden from teachers — only the admin can see the author when needed')}</Text>
        </View>
        <CommunityAvatar anonymous size={34} />
      </Pressable>
      <View style={[styles.editor, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <TextInput
          multiline
          autoFocus
          value={body}
          onChangeText={setBody}
          placeholder={t('شارك خبرتك أو سؤالك مع زملائك المعلمين...', 'Share your experience or question with fellow teachers...')}
          placeholderTextColor={colors.mutedForeground}
          style={[styles.input, { color: colors.foreground, textAlign: direction === 'rtl' ? 'right' : 'left', writingDirection: direction }]}
          maxLength={5000}
        />
      </View>
      <View style={styles.noteRow}>
        <Text style={[styles.noteText, { color: colors.mutedForeground, writingDirection: direction }]}>{t('المنشورات تخضع لإشراف الإدارة حفاظاً على جودة النقاش', 'Posts are moderated by the admin to keep the discussion useful')}</Text>
        <Icon name="flag" size={12} color={colors.mutedForeground} />
      </View>
      <Pressable
        accessibilityRole="button"
        disabled={publishing || !body.trim()}
        onPress={() => { void publish(); }}
        style={({ pressed }) => [styles.publishButton, { backgroundColor: publishing || !body.trim() ? colors.muted : colors.teal }, pressed && styles.pressed]}
      >
        <Text style={styles.publishText}>{publishing ? t('جارٍ النشر…', 'Publishing…') : t('نشر', 'Publish')}</Text>
      </Pressable>
    </Screen>
  );
}

const styles = StyleSheet.create({
  sectionLabel: { fontSize: 13, fontFamily: 'Inter_700Bold', marginBottom: 10, textAlign: 'right' },
  identityOption: { borderRadius: 14, borderWidth: 1.5, padding: 12, marginBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 10 },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  identityCopy: { flex: 1, alignItems: 'flex-end' },
  identityTitle: { fontSize: 13.5, fontFamily: 'Inter_700Bold' },
  identityBody: { fontSize: 11, fontFamily: 'Inter_400Regular', marginTop: 3, lineHeight: 17, textAlign: 'right' },
  editor: { borderRadius: 16, borderWidth: 1, padding: 14, marginTop: 8, minHeight: 150 },
  input: { flex: 1, fontSize: 13.5, lineHeight: 24, fontFamily: 'Inter_400Regular', textAlignVertical: 'top' },
  noteRow: { flexDirection: 'row', alignItems: 'center', gap: 6, justifyContent: 'flex-end', marginTop: 12 },
  noteText: { fontSize: 11, fontFamily: 'Inter_400Regular' },
  publishButton: { marginTop: 16, minHeight: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  publishText: { fontSize: 14, color: '#FFFFFF', fontFamily: 'Inter_700Bold' },
  guardText: { fontSize: 13, fontFamily: 'Inter_400Regular', textAlign: 'center', marginTop: 40 },
  pressed: { opacity: 0.72 },
});
