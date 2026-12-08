import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useColors } from '@/hooks/useColors';
import { useAjyal } from '@/hooks/useAjyal';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { aggregateStudentBalance, StudentBalanceSummary } from '@/lib/studentBalance';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';
import { Header, Icon, Screen } from '@/components/AjyalUI';

type MenuItem = {
  icon: 'search' | 'zap' | 'message-circle' | 'book-open' | 'users' | 'briefcase' | 'credit-card' | 'help-circle' | 'settings' | 'calendar' | 'clipboard' | 'bell' | 'user' | 'star' | 'file-text' | 'award' | 'dollar-sign' | 'phone' | 'camera' | 'inbox' | 'shield';
  title: string;
  body: string;
  route?: string;
  tone: 'navy' | 'teal' | 'gold';
  balance?: boolean;
};

const commonItems: MenuItem[] = [
  { icon: 'star', title: 'التقييمات', body: 'شارك رأيك وراجع ملاحظات الجلسات', route: '/rating', tone: 'gold' },
  { icon: 'settings', title: 'إعدادات التطبيق', body: 'اللغة والمظهر والوضع الليلي', route: '/settings', tone: 'navy' },
];

const notificationItems: MenuItem[] = [
  { icon: 'bell', title: 'الإشعارات', body: 'كل إشعاراتك مرتبة حسب النوع', route: '/notifications', tone: 'gold' },
];

const permissionsItems: MenuItem[] = [
  { icon: 'shield', title: 'أذونات التطبيق', body: 'ظهور المكالمات على الشاشة والبطارية بلا قيود', route: '/permissions', tone: 'navy' },
    { icon: 'bell', title: 'اختبار الإشعارات', body: 'حالة الإشعارات على جهازك وإرسال إشعار تجريبي', route: '/notification-test', tone: 'gold' },
];

const studentItems: MenuItem[] = [
  { icon: 'credit-card', title: 'رصيد الباقة', body: 'تفاصيل الباقة والاستهلاك الفعلي', route: '/subscription', tone: 'teal', balance: true },
  { icon: 'file-text', title: 'الفواتير', body: 'راجع السجل', route: '/invoices', tone: 'gold' },
  { icon: 'camera', title: 'مساعد الواجبات البصري', body: 'صوّر واجبك واحصل على شرح خطوة بخطوة', route: '/homework-solver', tone: 'teal' },
  { icon: 'help-circle', title: 'مركز المساعدة', body: 'اسأل عن دروسك وواجباتك وتقدمك', route: '/help-center', tone: 'teal' },
];

const teacherItems: MenuItem[] = [
  { icon: 'calendar', title: 'الجلسات والحجوزات', body: 'نظرة على مواعيدك القادمة', route: '/bookings', tone: 'navy' },
  { icon: 'clipboard', title: 'الواجبات والمراجعة', body: 'راجع تسليمات الطلاب واعتمد النتائج', route: '/assignments', tone: 'gold' },
  { icon: 'book-open', title: 'جهّز المادة العلمية', body: 'روابط الكتب والمصادر لتجهيز الدروس', route: '/teacher-learning-materials', tone: 'teal' },
  { icon: 'credit-card', title: 'المحفظة والأرباح', body: 'رصيدك وطلبات السحب', route: '/wallet', tone: 'gold' },
  { icon: 'dollar-sign', title: 'سحب الأرباح', body: 'الرصيد المتاح وطلبات السحب السابقة', route: '/teacher-withdrawals', tone: 'teal' },
  { icon: 'phone', title: 'محفظة الاتصال', body: 'رصيد المحفظة وسجل المكالمات الهاتفية', route: '/call-wallet', tone: 'navy' },
];

const menuTranslations: Record<string, string> = {
  'المجتمع المهنى': 'Professional community',
  'شارك الخبرات والأسئلة مع زملائك المعلمين': 'Share experiences and questions with fellow teachers',
  'التقييمات': 'Ratings',
  'شارك رأيك وراجع ملاحظات الجلسات': 'Share feedback and review session notes',
  'الإشعارات': 'Notifications',
  'كل إشعاراتك مرتبة حسب النوع': 'All your notifications, organized by type',
  'مركز المساعدة': 'Help center',
  'اسأل عن دروسك وواجباتك وتقدمك': 'Ask about your lessons, homework, and progress',
  'تواصل مع الفريق': 'Contact the team',
  'الدعم الفني والتذاكر': 'Technical support and tickets',
  'إعدادات التطبيق': 'App settings',
  'اللغة والمظهر والوضع الليلي': 'Language, appearance, and dark mode',
  'رصيد الباقة': 'Plan balance',
  'تفاصيل الباقة والاستهلاك الفعلي': 'Plan details and actual usage',
  'المدرس المساعد AI': 'AI tutor',
  'اسأل المدرس الذكي المرتبط بحسابك': 'Ask the smart tutor linked to your account',
  'مساعد الواجبات البصري': 'Visual homework helper',
  'صوّر واجبك واحصل على شرح خطوة بخطوة': 'Take a photo of your homework and get a step-by-step explanation',
  'المواد التعليمية': 'Learning materials',
  'جهّز المادة العلمية': 'Prepare lesson materials',
  'روابط الكتب والمصادر لتجهيز الدروس': 'Books and sources for lesson preparation',
  'شاهد تسجيلات الجلسات والمواد المرتبطة بها': 'Watch session recordings and related materials',
  'راجع تسجيلات الجلسات المرتبطة بطلابك': 'Review session recordings linked to your students',
  'الفواتير': 'Invoices',
  'راجع السجل': 'Review your history',
  'سحب الأرباح': 'Withdraw earnings',
  'الرصيد المتاح وطلبات السحب السابقة': 'Available balance and past withdrawal requests',
  'محفظة الاتصال': 'Call wallet',
  'الجلسات والحجوزات': 'Sessions & bookings',
  'نظرة على مواعيدك القادمة': 'A look at your upcoming appointments',
  'المحفظة والأرباح': 'Wallet & earnings',
  'رصيدك وطلبات السحب': 'Your balance and withdrawal requests',
  'رصيد المحفظة وسجل المكالمات الهاتفية': 'Your wallet balance and phone call history',
  'الطلبات': 'Requests',
  'راجع طلبات الطلاب الجديدة واقبلها أو ارفضها': 'Review new student requests and accept or decline them',
  'الطلاب': 'Students',
  'تابع طلابك وابدأ محادثة أو مكالمة': 'Track students and start a chat or call',
  'الواجبات والمراجعة': 'Assignments and review',
  'راجع تسليمات الطلاب واعتمد النتائج': 'Review student submissions and approve results',
};

export default function MoreScreen() {
  const colors = useColors();
  const { role, isAuthenticated, roleResolved } = useAjyal();
  const { user } = useAuth();
  const canLoadRoleData = isAuthenticated && roleResolved;
  const isStudent = role === 'student';
  const studentBalanceQuery = useQuery({
    queryKey: ['student-active-balance', user?.id],
    enabled: canLoadRoleData && isStudent && Boolean(user?.id) && Boolean(supabase),
    staleTime: 30_000,
    refetchInterval: canLoadRoleData && isStudent ? 60_000 : false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    queryFn: async () => {
      if (!supabase || !user?.id) throw new Error('Student balance is unavailable.');
      const { data, error } = await supabase
        .from('user_subscriptions')
        .select('is_active,remaining_minutes,sessions_remaining,subscription_plans(name_ar)')
        .eq('user_id', user.id)
        .eq('is_active', true)
        .gt('remaining_minutes', 0)
        .order('created_at', { ascending: true });
      if (error) throw error;
      return aggregateStudentBalance((data ?? []) as Array<Record<string, unknown>>);
    },
  });
  const balanceSummary = {
    checking: studentBalanceQuery.isLoading,
    balance: (studentBalanceQuery.isSuccess ? studentBalanceQuery.data : null) as StudentBalanceSummary | null,
  };
  const { t, direction, formatNumber } = useAppPreferences();
  const isRTL = direction === 'rtl';
  const items = role === 'student'
    ? studentItems
    : teacherItems;

  const openItem = (item: MenuItem) => {
    if (item.route) {
      router.push(item.route as never);
    }
  };

  return (
    <Screen>
      <Header
        title=""
        hideHeaderRow
      />

      <View style={[styles.directoryHeader, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={[styles.directoryGlow, { backgroundColor: colors.navySoft }]} />
        <View style={[styles.directoryGlowSecondary, { backgroundColor: colors.tealSoft }]} />
        <View style={[styles.directoryAccent, { backgroundColor: colors.primary }]} />
        <View style={[styles.directoryTopline, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <View style={[styles.directoryMark, { backgroundColor: colors.primary, borderColor: colors.card }]}>
            <Icon name="grid" size={18} color={colors.primaryForeground} />
          </View>
          <View style={[styles.directoryToplineCopy, { alignItems: isRTL ? 'flex-end' : 'flex-start' }]}>
            <Text style={[styles.directoryEyebrow, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? 'right' : 'left' }]}>{t('دليل الوصول السريع', 'Quick access directory')}</Text>
            <Text style={[styles.directoryTitle, { color: colors.foreground, writingDirection: direction, textAlign: isRTL ? 'right' : 'left' }]}>{t('كل شيء في مكانه', 'Everything in its place')}</Text>
          </View>
          <View style={[styles.roleBadge, { backgroundColor: colors.tealSoft }]}>
            <Icon name={role === 'student' ? 'book-open' : 'briefcase'} size={12} color={colors.teal} />
            <Text style={[styles.roleBadgeText, { color: colors.teal, writingDirection: direction }]}>{role === 'student' ? t('طالب', 'Student') : t('معلم', 'Teacher')}</Text>
          </View>
        </View>
        <Text style={[styles.directoryBody, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? 'right' : 'left' }]}>{t('أدواتك مرتبة حسب المهمة لتصل لما تحتاجه بسرعة وبدون تشتّت.', 'Your tools are grouped by purpose so you can reach what you need without the clutter.')}</Text>
        <View style={[styles.directoryFooter, { borderTopColor: colors.border, flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <View style={styles.directoryStat}>
            <Text style={[styles.directoryStatValue, { color: colors.primary }]}>{formatNumber(items.length + notificationItems.length + commonItems.length)}</Text>
            <Text style={[styles.directoryStatLabel, { color: colors.mutedForeground, writingDirection: direction }]}>{t('أداة متاحة', 'available tools')}</Text>
          </View>
          <View style={[styles.directoryLegend, { backgroundColor: colors.goldSoft }]}>
            <View style={[styles.directoryLegendDot, { backgroundColor: colors.accentForeground }]} />
            <Text style={[styles.directoryLegendText, { color: colors.accentForeground, writingDirection: direction }]}>{t('محدّثة لحسابك', 'Updated for you')}</Text>
          </View>
        </View>
      </View>

      {role !== 'student' && items.length ? (
        <ToolSection title={t('مساحة التدريس', 'Teaching space')} subtitle={t('أدواتك اليومية مع الطلاب والجلسات', 'Your daily tools for students and sessions')} icon="briefcase" items={items} onPress={openItem} />
      ) : null}

      {role === 'student' && items.length ? (
        <ToolSection title={t('مساحة التعلّم', 'Learning space')} subtitle={t('كل ما يساعدك على التقدم في دروسك', 'Everything that helps you move forward')} icon="book-open" items={items} onPress={openItem} balanceSummary={balanceSummary} />
      ) : null}

      <ToolSection title={t('الإشعارات', 'Notifications')} subtitle={t('تابع المستجدات مرتبة حسب نوعها', 'Stay up to date with organized notifications')} icon="bell" items={notificationItems} onPress={openItem} />

      <ToolSection title={t('الأذونات', 'Permissions')} subtitle={t('المكالمات على الشاشة والبطارية', 'Calls on screen and battery')} icon="shield" items={permissionsItems} onPress={openItem} />

      <ToolSection title={t('الحساب والمنصة', 'Account & platform')} subtitle={t('إدارة حسابك ومتابعة كل جديد', 'Manage your account and stay up to date')} icon="settings" items={commonItems} onPress={openItem} />

      <Pressable testID="support-link" onPress={() => router.push('/support')} style={({ pressed }) => [styles.support, { backgroundColor: colors.tealSoft, borderColor: colors.border }, pressed && styles.pressed]}>
        <View style={[styles.supportIcon, { backgroundColor: colors.teal }]}><Icon name="message-circle" size={18} color={colors.primaryForeground} /></View>
        <View style={styles.supportCopy}><Text style={[styles.supportTitle, { color: colors.foreground }]}>{t('تواصل مع الفريق', 'Contact the team')}</Text><Text style={[styles.supportBody, { color: colors.mutedForeground }]}>{t('الدعم الفني والتذاكر', 'Technical support and tickets')}</Text></View>
        <Icon name="arrow-left" size={17} color={colors.teal} />
      </Pressable>
    </Screen>
  );
}

type BalanceSummary = { checking: boolean; balance: StudentBalanceSummary | null };

function ToolSection({ title, subtitle, icon, items, onPress, balanceSummary }: { title: string; subtitle: string; icon: MenuItem['icon']; items: MenuItem[]; onPress: (item: MenuItem) => void; balanceSummary?: BalanceSummary }) {
  const colors = useColors();
  const { direction } = useAppPreferences();
  const isRTL = direction === 'rtl';
  return (
    <View style={styles.sectionBlock}>
      <View style={[styles.sectionHeader, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
        <View style={[styles.sectionIcon, { backgroundColor: colors.navySoft }]}><Icon name={icon} size={16} color={colors.primary} /></View>
        <View style={[styles.sectionHeaderCopy, { alignItems: isRTL ? 'flex-end' : 'flex-start' }]}>
          <Text style={[styles.sectionTitle, { color: colors.foreground, writingDirection: direction, textAlign: isRTL ? 'right' : 'left' }]}>{title}</Text>
          <Text style={[styles.sectionSubtitle, { color: colors.mutedForeground, writingDirection: direction, textAlign: isRTL ? 'right' : 'left' }]}>{subtitle}</Text>
        </View>
        <View style={[styles.sectionCountPill, { backgroundColor: colors.navySoft }]}>
          <Text style={[styles.sectionCount, { color: colors.primary, writingDirection: direction }]}>{items.length}</Text>
        </View>
      </View>
      <View style={styles.listCard}>
        {items.map((item, index) => <ToolRow key={item.title} item={item} last={index === items.length - 1} onPress={() => onPress(item)} balanceSummary={balanceSummary} />)}
      </View>
    </View>
  );
}

function ToolRow({ item, last, onPress, balanceSummary }: { item: MenuItem; last: boolean; onPress: () => void; balanceSummary?: BalanceSummary }) {
  const colors = useColors();
  const { t, direction, formatNumber } = useAppPreferences();
  const isRTL = direction === 'rtl';
  const tone = item.tone === 'navy' ? colors.primary : item.tone === 'gold' ? colors.accentForeground : colors.teal;
  const background = colors.card;
  const activeBalance = item.balance && balanceSummary?.balance ? balanceSummary.balance : null;
  const balanceChecking = Boolean(item.balance && balanceSummary?.checking && !activeBalance);
  return (
    <Pressable testID={`tool-${item.title}`} onPress={onPress} style={({ pressed }) => [styles.toolPressable, last && styles.toolRowLast, pressed && styles.pressed]}>
      <LinearGradient
        colors={[colors.card, colors.card]}
        start={{ x: 0.1, y: 0 }}
        end={{ x: 0.95, y: 1 }}
        style={[styles.toolRow, { borderColor: colors.border, flexDirection: isRTL ? 'row-reverse' : 'row' }]}
      >
        <View style={[styles.toolGlow, { backgroundColor: colors.muted }]} />
        <View style={[styles.toolAccent, isRTL ? { right: 0 } : { left: 0 }, { backgroundColor: tone }]} />
        <View style={[styles.toolIcon, { backgroundColor: colors.card, borderColor: background }]}><Icon name={item.icon} size={17} color={tone} /></View>
        <View style={[styles.toolCopy, { alignItems: isRTL ? 'flex-end' : 'flex-start' }]}>
          <View style={{ flexDirection: isRTL ? 'row-reverse' : 'row', alignItems: 'center', gap: 6, width: '100%', justifyContent: 'flex-start' }}>
            <Text numberOfLines={1} style={[styles.toolTitle, { color: colors.foreground, writingDirection: direction, textAlign: isRTL ? 'right' : 'left', width: undefined, flexShrink: 1 }]}>{t(item.title, menuTranslations[item.title] ?? item.title)}</Text>
            {item.balance ? (
              <View style={[styles.balanceBadge, { backgroundColor: colors.tealSoft }]}>
                <View style={[styles.balanceBadgeDot, { backgroundColor: activeBalance || balanceChecking ? colors.teal : colors.mutedForeground }]} />
                <Text style={[styles.balanceBadgeText, { color: colors.teal, writingDirection: direction }]}>{balanceChecking ? t('جارٍ التحقق', 'Checking') : activeBalance ? t('نشط', 'Active') : t('غير نشط', 'Inactive')}</Text>
              </View>
            ) : null}
          </View>
          <Text numberOfLines={2} style={[styles.toolBody, activeBalance ? { color: colors.accentForeground, fontFamily: 'Inter_600SemiBold' } : null, { writingDirection: direction, textAlign: isRTL ? 'right' : 'left' }]}>{activeBalance ? `${formatNumber(activeBalance.remainingMinutes)} ${t('دقيقة متاحة', 'minutes available')} · ${formatNumber(activeBalance.sessionsRemaining)} ${t('جلسة متبقية', 'sessions left')}${activeBalance.planName ? ` · ${activeBalance.planName}` : ''}` : t(item.body, menuTranslations[item.body] ?? item.body)}</Text>
        </View>
        <View style={[styles.toolArrow, { backgroundColor: colors.card, borderColor: background }]}>
          <Icon name={isRTL ? 'arrow-left' : 'arrow-right'} size={14} color={tone} />
        </View>
      </LinearGradient>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  directoryHeader: { borderWidth: 1, borderRadius: 22, padding: 14, marginBottom: 22, position: 'relative', overflow: 'hidden', shadowColor: '#173E8C', shadowOpacity: 0.12, shadowRadius: 16, shadowOffset: { width: 0, height: 7 }, elevation: 4 },
  directoryGlow: { position: 'absolute', width: 180, height: 180, borderRadius: 90, top: -116, left: -46, opacity: 0.72 },
  directoryGlowSecondary: { position: 'absolute', width: 112, height: 112, borderRadius: 56, bottom: -78, right: -30, opacity: 0.7 },
  directoryAccent: { position: 'absolute', height: 4, width: 64, borderRadius: 2, top: 0, left: 22, opacity: 0.9 },
  directoryTopline: { alignItems: 'center', gap: 10 },
  directoryMark: { width: 42, height: 42, borderRadius: 14, borderWidth: 2, alignItems: 'center', justifyContent: 'center', shadowColor: '#173E8C', shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  directoryToplineCopy: { flex: 1 },
  directoryEyebrow: { fontSize: 9, fontFamily: 'Inter_500Medium' },
  directoryTitle: { fontSize: 18, lineHeight: 24, marginTop: 2, fontFamily: 'Inter_700Bold' },
  roleBadge: { minHeight: 26, borderRadius: 9, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 4 },
  roleBadgeText: { fontSize: 9, fontFamily: 'Inter_700Bold' },
  directoryBody: { fontSize: 11, lineHeight: 17, marginTop: 12, fontFamily: 'Inter_400Regular' },
  directoryFooter: { borderTopWidth: 1, marginTop: 13, paddingTop: 10, alignItems: 'center', justifyContent: 'space-between' },
  directoryStat: { flexDirection: 'row', alignItems: 'baseline', gap: 5 },
  directoryStatValue: { fontSize: 17, fontFamily: 'Inter_700Bold' },
  directoryStatLabel: { fontSize: 9, fontFamily: 'Inter_500Medium' },
  directoryLegend: { minHeight: 24, borderRadius: 8, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 5 },
  directoryLegendDot: { width: 5, height: 5, borderRadius: 3 },
  directoryLegendText: { fontSize: 8, fontFamily: 'Inter_700Bold' },
  sectionBlock: { marginBottom: 24 },
  sectionHeader: { alignItems: 'center', gap: 10, marginBottom: 11 },
  sectionIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  sectionHeaderCopy: { flex: 1 },
  sectionTitle: { fontSize: 15, lineHeight: 20, fontFamily: 'Inter_700Bold' },
  sectionSubtitle: { fontSize: 10, lineHeight: 15, marginTop: 2, fontFamily: 'Inter_400Regular' },
  sectionCountPill: { minWidth: 26, height: 26, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  sectionCount: { fontSize: 11, textAlign: 'center', fontFamily: 'Inter_700Bold' },
  listCard: { paddingHorizontal: 0 },
  toolPressable: { minHeight: 82, borderRadius: 17, marginBottom: 10, shadowColor: '#173E8C', shadowOpacity: 0.11, shadowRadius: 15, shadowOffset: { width: 0, height: 6 }, elevation: 3 },
  toolRowLast: { marginBottom: 0 },
  toolRow: { minHeight: 82, paddingVertical: 12, paddingHorizontal: 12, gap: 10, alignItems: 'center', borderWidth: 1, borderRadius: 17, position: 'relative', overflow: 'hidden' },
  toolGlow: { position: 'absolute', width: 132, height: 132, borderRadius: 66, top: -70, left: -46, opacity: 0.42 },
  toolAccent: { position: 'absolute', top: 13, bottom: 13, width: 4, borderRadius: 2, opacity: 0.82 },
  toolIcon: { width: 43, height: 43, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center', shadowColor: '#173E8C', shadowOpacity: 0.12, shadowRadius: 7, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  toolCopy: { flex: 1, minWidth: 0 },
  toolTitle: { width: '100%', fontSize: 12.5, lineHeight: 18, fontFamily: 'Inter_700Bold' },
  toolBody: { width: '100%', fontSize: 10, lineHeight: 15, marginTop: 3, fontFamily: 'Inter_400Regular' },
  toolArrow: { width: 30, height: 30, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  balanceBadge: { minHeight: 20, borderRadius: 7, paddingHorizontal: 7, flexDirection: 'row', alignItems: 'center', gap: 4 },
  balanceBadgeDot: { width: 4, height: 4, borderRadius: 2 },
  balanceBadgeText: { fontSize: 8.5, fontFamily: 'Inter_700Bold' },
  support: { minHeight: 72, borderRadius: 19, borderWidth: 1, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 4 },
  supportIcon: { width: 37, height: 37, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  supportCopy: { flex: 1, alignItems: 'flex-end' },
  supportTitle: { fontSize: 12, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
  supportBody: { fontSize: 10, fontFamily: 'Inter_400Regular', marginTop: 3, writingDirection: 'rtl' },
  pressed: { opacity: 0.72 },
});