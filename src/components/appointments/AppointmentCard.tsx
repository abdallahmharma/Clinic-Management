"use client";

import * as React from 'react';
import Link from 'next/link';
import {
  Calendar as CalendarIcon,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit3,
  FileText,
  Loader2,
  MessageCircle,
  MoreVertical,
  Phone,
  StickyNote,
  Stethoscope,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AppointmentStatusBadge } from '@/components/appointments/AppointmentStatusBadge';
import { APPOINTMENT_STATUS_OPTIONS } from '@/lib/appointment-status';
import {
  buildPhoneTelHref,
  buildWhatsAppUrl,
  formatJordanLocalPhone,
} from '@/lib/utils';
import type { Appointment } from '@/lib/types';

export interface AppointmentCardProps {
  appointment: Appointment;
  rawPhone?: string;
  formattedDate: string;
  isToday: boolean;
  isTimeUpcoming: boolean;
  isUpcoming: boolean;
  showDate?: boolean;
  isUpdatingStatus?: boolean;
  isDeleting?: boolean;
  onStatusChange: (appointment: Appointment, nextStatus: string) => void;
  onEdit: (appointment: Appointment) => void;
  onRequestDelete: (appointment: Appointment) => void;
}

export const AppointmentCard = React.memo(function AppointmentCard({
  appointment,
  rawPhone = '',
  formattedDate,
  isToday,
  isTimeUpcoming,
  isUpcoming,
  showDate = false,
  isUpdatingStatus = false,
  isDeleting = false,
  onStatusChange,
  onEdit,
  onRequestDelete,
}: AppointmentCardProps) {
  const [isNotesExpanded, setIsNotesExpanded] = React.useState(false);
  const [isNotesTruncated, setIsNotesTruncated] = React.useState(false);
  const notesRef = React.useRef<HTMLParagraphElement | null>(null);

  const trimmedNotes = appointment.notes?.trim() || '';
  const timeShort = appointment.time.slice(0, 5);
  const effectivePhone = rawPhone || appointment.patientPhone || '';
  const displayPhone = formatJordanLocalPhone(effectivePhone);
  const telHref = buildPhoneTelHref(effectivePhone);
  const staffLabel = appointment.staffName?.trim() || 'غير محدد';

  const whatsAppUrl = React.useMemo(
    () =>
      buildWhatsAppUrl({
        phone: effectivePhone,
        patientName: appointment.patientName,
        appointmentDate: formattedDate,
        appointmentTime: timeShort,
        sessionType: appointment.type,
      }),
    [effectivePhone, appointment.patientName, formattedDate, timeShort, appointment.type]
  );

  React.useEffect(() => {
    setIsNotesExpanded(false);
  }, [appointment.id, trimmedNotes]);

  React.useEffect(() => {
    if (!trimmedNotes) {
      setIsNotesTruncated(false);
      return;
    }

    const checkOverflow = () => {
      const el = notesRef.current;
      if (!el || isNotesExpanded) return;
      setIsNotesTruncated(el.scrollHeight > el.clientHeight + 2);
    };

    checkOverflow();

    if (typeof ResizeObserver !== 'undefined' && notesRef.current) {
      const observer = new ResizeObserver(checkOverflow);
      observer.observe(notesRef.current);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', checkOverflow);
    return () => window.removeEventListener('resize', checkOverflow);
  }, [trimmedNotes, isNotesExpanded]);

  const isBusy = isUpdatingStatus || isDeleting;

  return (
    <Card
      className={`shadow-sm transition-colors hover:border-primary/40 overflow-hidden ${
        isToday && isUpcoming ? 'border-primary/35 bg-card' : ''
      }`}
    >
      <CardContent className="p-3.5 sm:p-4 lg:p-5 space-y-3">
        {/* Top Row: Time + Status + Session Type on Right (start), 3-dot Menu in Top-Left Corner (end) */}
        <div className="flex items-start justify-between gap-2 min-w-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1 pt-0.5">
            <div
              className="inline-flex items-center gap-1.5 rounded-lg border bg-primary/5 px-2.5 py-1 text-sm sm:text-base font-bold text-primary shrink-0"
              dir="ltr"
            >
              <Clock className="h-4 w-4 shrink-0" />
              <span className="tabular-nums">{timeShort}</span>
            </div>

            <AppointmentStatusBadge status={appointment.status} />

            <Badge
              variant={isUpcoming ? 'default' : 'secondary'}
              className="text-[11px] font-medium"
            >
              {isToday
                ? isTimeUpcoming
                  ? 'اليوم · قادم'
                  : 'اليوم · منتهي'
                : isTimeUpcoming
                  ? 'قادم'
                  : 'سابق'}
            </Badge>

            {appointment.type ? (
              <Badge variant="outline" className="gap-1 font-medium text-xs shrink-0">
                <Stethoscope className="h-3.5 w-3.5 text-primary shrink-0" />
                <span>{appointment.type}</span>
              </Badge>
            ) : null}
          </div>

          <DropdownMenu dir="rtl">
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={isBusy}
                onClick={(e) => e.stopPropagation()}
                className="h-10 w-10 -mt-1 -me-1 text-muted-foreground hover:text-foreground shrink-0 rounded-full"
                aria-label="المزيد من الإجراءات"
              >
                <MoreVertical className="h-5 w-5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" collisionPadding={12} className="w-44">
              <DropdownMenuItem
                onSelect={() => onEdit(appointment)}
                className="cursor-pointer gap-2"
              >
                <Edit3 className="h-4 w-4 text-primary" />
                <span>تعديل الموعد</span>
              </DropdownMenuItem>
              <DropdownMenuItem asChild className="cursor-pointer gap-2">
                <Link href={`/patients/${appointment.patientId}`}>
                  <FileText className="h-4 w-4 text-primary" />
                  <span>عرض السجل</span>
                </Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => onRequestDelete(appointment)}
                className="cursor-pointer gap-2 text-destructive focus:text-destructive focus:bg-destructive/10"
              >
                <Trash2 className="h-4 w-4" />
                <span>حذف الموعد</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Patient Name + Clickable Phone (tel:) */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-1.5 sm:gap-x-4 sm:gap-y-1 min-w-0">
          <Link
            href={`/patients/${appointment.patientId}`}
            className="text-base sm:text-lg font-bold text-primary hover:underline break-words leading-snug min-w-0"
          >
            {appointment.patientName}
          </Link>

          {telHref ? (
            <a
              href={telHref}
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground hover:text-primary hover:underline underline-offset-4 w-fit select-text"
              aria-label={`اتصال بالمريض ${appointment.patientName} على الرقم ${displayPhone}`}
            >
              <Phone className="h-4 w-4 text-primary shrink-0" />
              <span dir="ltr" className="font-mono">
                {displayPhone}
              </span>
            </a>
          ) : displayPhone ? (
            <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground w-fit select-text">
              <Phone className="h-4 w-4 text-primary shrink-0" />
              <span dir="ltr" className="font-mono">
                {displayPhone}
              </span>
            </span>
          ) : null}
        </div>

        {/* Staff Member + Optional Date (only when not grouped by day) */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm text-muted-foreground min-w-0">
          <span className="inline-flex items-center gap-1.5">
            <UserCheck className="h-4 w-4 text-primary/80 shrink-0" />
            <span>
              الموظف:{' '}
              <span className="font-medium text-foreground">{staffLabel}</span>
            </span>
          </span>

          {showDate ? (
            <span className="inline-flex items-center gap-1.5">
              <CalendarIcon className="h-4 w-4 text-primary/80 shrink-0" />
              <span>{formattedDate}</span>
            </span>
          ) : null}
        </div>

        {/* Notes (rendered only when non-empty; clamped to 2 lines with toggle) */}
        {trimmedNotes ? (
          <div className="rounded-lg bg-muted/50 px-3 py-2 text-xs sm:text-sm space-y-1 min-w-0">
            <div className="flex items-start gap-2 min-w-0">
              <StickyNote className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
              <p
                ref={notesRef}
                className={`text-foreground leading-relaxed break-words flex-1 min-w-0 ${
                  isNotesExpanded ? '' : 'line-clamp-2'
                }`}
              >
                {trimmedNotes}
              </p>
            </div>
            {(isNotesTruncated || isNotesExpanded) && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsNotesExpanded((prev) => !prev);
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline ps-6"
              >
                {isNotesExpanded ? (
                  <>
                    <span>عرض أقل</span>
                    <ChevronUp className="h-3.5 w-3.5" />
                  </>
                ) : (
                  <>
                    <span>عرض المزيد</span>
                    <ChevronDown className="h-3.5 w-3.5" />
                  </>
                )}
              </button>
            )}
          </div>
        ) : null}

        {/* Bottom Primary Actions: Status Change + WhatsApp Reminder */}
        <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-between gap-2 pt-3 border-t min-w-0">
          <div className="min-w-0 sm:w-[160px]">
            <Select
              value={appointment.status}
              onValueChange={(value) => onStatusChange(appointment, value)}
              disabled={isBusy}
            >
              <SelectTrigger
                className="h-10 sm:h-9 w-full text-xs font-medium"
                aria-label={`تغيير حالة موعد ${appointment.patientName}`}
              >
                {isUpdatingStatus ? (
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    <span>جاري الحفظ...</span>
                  </span>
                ) : (
                  <SelectValue />
                )}
              </SelectTrigger>
              <SelectContent>
                {APPOINTMENT_STATUS_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value} className="text-xs">
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {whatsAppUrl ? (
            <Button
              variant="outline"
              size="sm"
              asChild
              className="h-10 sm:h-9 w-full sm:w-auto sm:px-4 border-emerald-600/40 text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
            >
              <a
                href={whatsAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                aria-label={`تذكير واتساب للمريض ${appointment.patientName}`}
              >
                <MessageCircle className="ms-1.5 h-4 w-4 shrink-0" />
                <span>تذكير واتساب</span>
              </a>
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled
              className="h-10 sm:h-9 w-full sm:w-auto sm:px-4"
              title="رقم الهاتف غير صالح أو غير متوفر لإرسال رسالة واتساب"
            >
              <MessageCircle className="ms-1.5 h-4 w-4 shrink-0" />
              <span>تذكير واتساب</span>
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
});
