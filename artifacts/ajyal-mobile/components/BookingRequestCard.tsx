import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useAppPreferences } from '@/contexts/AppPreferencesContext';
import { Icon } from '@/components/AjyalUI';
import SwipeDecisionControl from '@/components/SwipeDecisionControl';
import type { BookingRequest } from '@workspace/api-client-react';

export function BookingRequestCard({ request, groupCount = 1, groupItems = [request], compact = false, busy, cancelling, deleting, onExpired, onCancel, onDelete, onDecision }: { request: BookingRequest; groupCount?: number; groupItems?: BookingRequest[]; compact?: boolean; busy?: boolean; cancelling?: boolean; deleting?: boolean; onExpired?: () => void; onCancel?: () => void; onDelete?: () => void; onDecision?: (status: 'accepted' | 'rejected') => void }) {
  const colors = useColors();
  const { t, locale, direction } = useAppPreferences();
  const [expanded, setExpanded] = useState(request.status === 'open');
  const [now, setNow] = useState(Date.now());
  const expiryNotified = useRef(false);
  const status = request.status === 'open' ? t('طلب جديد', 'New request') : request.status === 'accepted' ? t('مقبول', 'Accepted') : request.status === 'rejected' ? t('مرفوض', 'Rejected') : request.status === 'cancelled' ? t('ملغى', 'Cancelled') : request.status === 'expired' ? t('منتهي', 'Ended') : request.status;
  const statusColor = request.status === 'accepted' ? colors.teal : request.status === 'open' ? colors.accentForeground : request.status === 'rejected' || request.status === 'cancelled' || request.status === 'expired' ? colors.destructive : colors.primary;
  const statusBackground = request.status === 'accepted' ? colors.tealSoft : request.status === 'open' ? colors.goldSoft : request.status === 'rejected' || request.status === 'cancelled' || request.status === 'expired' ? colors.accent : colors.navySoft;
  const date = new Date(request.scheduledAt);
  const dateLabel = Number.isNaN(date.getTime()) ? t('موعد غير محدد', 'Time not specified') : `${date.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' })} · ${date.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })}`;
  const expiryDate = request.expiresAt ? new Date(request.expiresAt) : null;
  const expiryLabel = expiryDate && !Number.isNaN(expiryDate.getTime()) ? expiryDate.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' }) : null;
  const remainingMs = expiryDate && !Number.isNaN(expiryDate.getTime()) ? expiryDate.getTime() - now : null;
  const remainingMinutes = remainingMs === null ? null : Math.max(0, Math.ceil(remainingMs / 60_000));
  const remainingLabel = remainingMinutes === null ? null : remainingMinutes >= 60
    ? `${Math.floor(remainingMinutes / 60)} ${t('ساعة', 'h')} ${remainingMinutes % 60 ? `${remainingMinutes % 60} ${t('دقيقة', 'min')}` : ''}`.trim()
    : `${remainingMinutes} ${t('دقيقة', 'min')}`;
  useEffect(() => {
    if (request.status !== 'open' || !expiryDate || remainingMs === null || remainingMs <= 0) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, [request.status, request.expiresAt, remainingMs]);
  useEffect(() => {
    if (remainingMs === null || remainingMs > 0) {
      expiryNotified.current = false;
      return;
    }
    if (request.status === 'open' && !expiryNotified.current) {
      expiryNotified.current = true;
      onExpired?.();
    }
  }, [request.status, remainingMs, onExpired]);
  return (
    <View style={[styles.requestCard, compact && styles.requestCardCompact, { backgroundColor: colors.card, borderColor: colors.border, borderRightColor: statusColor }]}>
      <View style={styles.requestTop}>
        <Pressable onPress={() => setExpanded((value) => !value)} style={styles.requestTopToggle}>
          <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.mutedForeground} />
            <View style={[styles.requestStatus, { backgroundColor: colors.navySoft }]}><Text style={[styles.requestStatusText, { color: colors.primary }]}>{t('عن بُعد', 'Online')}</Text></View>
            <View style={[styles.requestStatus, { backgroundColor: statusBackground }]}><Text style={[styles.requestStatusText, { color: statusColor }]}>{status}</Text></View>
            <Text numberOfLines={compact ? 1 : undefined} style={[styles.requestSubject, compact && styles.requestSubjectCompact, { color: colors.foreground, writingDirection: direction }]}>{request.subject}</Text>
        </Pressable>
        {onDelete ? <Pressable
          testID={`delete-booking-request-${request.id}`}
          accessibilityRole="button"
          accessibilityLabel={t('حذف طلب الحجز', 'Delete booking request')}
          disabled={deleting}
          hitSlop={8}
          onPress={onDelete}
          style={({ pressed }) => [styles.requestDeleteButton, { borderColor: colors.destructive, opacity: deleting ? 0.45 : 1 }, pressed && styles.pressed]}
        >
          <Icon name="trash-2" size={15} color={colors.destructive} />
        </Pressable> : null}
      </View>
       {expanded ? <><Text style={[styles.requestMeta, { color: colors.mutedForeground, writingDirection: direction }]}>{request.studentName ? `${t('الطالب', 'Student')}: ${request.studentName} · ` : ''}{dateLabel} · {request.durationMinutes} {t('دقيقة', 'min')}{typeof request.price === 'number' ? ` · ${t('السعر', 'Price')} ${request.price} ${t('ر.س', 'SAR')}` : ''}{groupCount > 1 ? ` · ${groupCount} ${t('حصص في طلب واحد', 'sessions in one request')}` : ''}</Text>
        {request.status === 'open' && !onDecision ? <Text style={[styles.requestReserveNote, { color: colors.mutedForeground }]}>{t('طلبك متاح للمعلمين؛ يظهر اسم المعلم بعد قبوله.', 'Your request is visible to teachers; the teacher’s name appears after acceptance.')}</Text> : null}
       {groupCount > 1 ? <View style={styles.requestSlotList}>{groupItems.map((item) => {
         const itemDate = new Date(item.scheduledAt);
         return <Text key={item.id} style={[styles.requestSlot, { color: colors.foreground, backgroundColor: colors.muted }]}>{itemDate.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' })} · {itemDate.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })}</Text>;
       })}</View> : null}
        {request.status === 'open' && remainingLabel && remainingMs !== null && remainingMs > 0 ? <Text style={[styles.requestMeta, { color: colors.mutedForeground, writingDirection: direction }]}>{t('متبقي على الطلب', 'Request time remaining')}: {remainingLabel} · {t('ينتهي الساعة', 'ends at')} {expiryLabel}</Text> : null}
       {request.status === 'open' && !onDecision ? <Text style={[styles.requestReserveNote, { color: colors.teal }]}>{t('الرصيد محجوز مؤقتاً فقط، ويعود متاحاً بعد رفض الطلب أو انتهائه.', 'Minutes are reserved temporarily and become available after rejection or expiry.')}</Text> : null}
       {request.status === 'rejected' || request.status === 'expired' ? <Text style={[styles.requestReserveNote, { color: colors.teal }]}>{t('عاد رصيد هذه المواعيد إلى المتاح للحجز.', 'The minutes for these times are available again.')}</Text> : null}
      {request.acceptedBy ? <Text style={[styles.requestMeta, { color: colors.mutedForeground, writingDirection: direction }]}>{t('تم القبول بواسطة المعلم', 'Accepted by the teacher')}</Text> : null}
        {onCancel && request.status === 'open' ? <Pressable disabled={cancelling} onPress={onCancel} style={[styles.requestCancelButton, { borderColor: colors.destructive }]}><Icon name="x-circle" size={14} color={colors.destructive} /><Text style={[styles.requestCancelText, { color: colors.destructive }]}>{cancelling ? t('جارٍ الإلغاء…', 'Cancelling…') : t('إلغاء الطلب', 'Cancel request')}</Text></Pressable> : null}
         {onDelete && (request.status === 'accepted' || ['rejected', 'cancelled', 'expired'].includes(request.status)) ? <Pressable disabled={deleting} onPress={onDelete} style={[styles.requestCancelButton, { borderColor: colors.destructive }]}><Icon name="trash-2" size={14} color={colors.destructive} /><Text style={[styles.requestCancelText, { color: colors.destructive }]}>{deleting ? t('جارٍ الحذف…', 'Deleting…') : t('حذف الطلب', 'Delete request')}</Text></Pressable> : null}
        {onDecision && request.status === 'open' ? <SwipeDecisionControl disabled={busy} onDecision={onDecision} /> : null}</> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  requestCard: { borderRadius: 18, borderWidth: 1, borderRightWidth: 2, padding: 12, gap: 7, shadowColor: '#173E8C', shadowOpacity: 0.08, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  requestCardCompact: { borderRadius: 13, padding: 8, gap: 4, shadowOpacity: 0.035, shadowRadius: 4, elevation: 1 },
  requestTop: { flexDirection: 'row-reverse', alignItems: 'center', gap: 7 },
  requestTopToggle: { flex: 1, flexDirection: 'row-reverse', alignItems: 'center', gap: 10, minHeight: 40 },
  requestDeleteButton: { width: 34, height: 34, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  requestSubject: { flex: 1, fontSize: 14, fontFamily: 'Inter_700Bold', textAlign: 'right', writingDirection: 'rtl' },
  requestSubjectCompact: { fontSize: 12 },
  requestStatus: { borderRadius: 9, paddingHorizontal: 9, paddingVertical: 6 },
  requestStatusText: { fontSize: 10, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
  requestMeta: { fontSize: 10, lineHeight: 16, fontFamily: 'Inter_400Regular', textAlign: 'right', writingDirection: 'rtl' },
  requestSlotList: { flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  requestSlot: { borderRadius: 8, paddingHorizontal: 7, paddingVertical: 5, fontSize: 9, fontFamily: 'Inter_500Medium', writingDirection: 'rtl' },
  requestReserveNote: { fontSize: 9, lineHeight: 14, fontFamily: 'Inter_600SemiBold', textAlign: 'right', writingDirection: 'rtl' },
  requestCancelButton: { minHeight: 36, borderRadius: 10, borderWidth: 1, flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'center', gap: 5, marginTop: 2 },
  requestCancelText: { fontSize: 9, fontFamily: 'Inter_700Bold', writingDirection: 'rtl' },
  pressed: { opacity: 0.72 },
});
