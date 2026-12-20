import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabasePublicConfig } from '@/lib/supabase/config';
import { getAuthenticatedServerUser } from '@/lib/supabase/server';
import { isSameOriginRequest } from '@/lib/whatsapp-server';
import {
  dispatchWebPushToSubscriptions,
  getAdminSupabaseClient,
  getWebPushEnvConfig,
  isMissingPushInfrastructureError,
  isValidPushEndpointUrl,
  type StoredPushSubscriptionRow,
} from '@/lib/push-server';

const testPushBodySchema = z
  .object({
    endpoint: z.string().trim().url().max(2048).optional(),
    sendToAllDevices: z.boolean().optional(),
  })
  .optional();

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Forbidden origin.' }, { status: 403 });
  }

  const supabaseConfig = getSupabasePublicConfig();
  if (!supabaseConfig) {
    return NextResponse.json(
      { error: 'قاعدة البيانات Supabase غير مهيأة بعد.' },
      { status: 503 }
    );
  }

  const { supabase: authClient, user } = await getAuthenticatedServerUser();
  if (!user) {
    return NextResponse.json(
      { error: 'غير مصرح. يرجى تسجيل الدخول أولاً.' },
      { status: 401 }
    );
  }

  const envConfig = getWebPushEnvConfig();
  if (!envConfig.isPushReady) {
    return NextResponse.json(
      {
        error:
          'مفاتيح VAPID غير مضبوطة على الخادم (NEXT_PUBLIC_VAPID_PUBLIC_KEY و VAPID_PRIVATE_KEY).',
      },
      { status: 503 }
    );
  }

  let parsedBody: z.infer<typeof testPushBodySchema> = undefined;
  try {
    const text = await request.text();
    if (text.trim()) {
      const json = JSON.parse(text);
      const parsed = testPushBodySchema.safeParse(json);
      if (!parsed.success) {
        return NextResponse.json({ error: 'بيانات الطلب غير صالحة.' }, { status: 400 });
      }
      parsedBody = parsed.data;
    }
  } catch {
    return NextResponse.json({ error: 'صيغة JSON غير صالحة.' }, { status: 400 });
  }

  if (parsedBody?.endpoint && !isValidPushEndpointUrl(parsedBody.endpoint)) {
    return NextResponse.json({ error: 'رابط الجهاز غير صالح.' }, { status: 400 });
  }

  const adminClient = getAdminSupabaseClient();
  const client = adminClient ?? authClient;
  if (!client) {
    return NextResponse.json(
      { error: 'تعذر الاتصال بقاعدة البيانات.' },
      { status: 503 }
    );
  }

  try {
    let query = client
      .from('push_subscriptions')
      .select('id, user_id, endpoint, p256dh, auth, is_active')
      .eq('is_active', true);

    if (parsedBody?.endpoint && !parsedBody.sendToAllDevices) {
      query = query.eq('endpoint', parsedBody.endpoint);
    } else if (!adminClient) {
      query = query.eq('user_id', user.id);
    }

    const { data, error } = await query;

    if (error) {
      if (isMissingPushInfrastructureError(error)) {
        return NextResponse.json(
          {
            error:
              'جدول push_subscriptions غير موجود في Supabase بعد. يرجى تنفيذ ملف supabase/setup_web_push.sql أولاً.',
          },
          { status: 503 }
        );
      }
      throw error;
    }

    const subscriptions = (data || []) as StoredPushSubscriptionRow[];
    if (subscriptions.length === 0) {
      return NextResponse.json(
        {
          error:
            'هذا الجهاز غير مشترك بعد. اضغط على "تفعيل إشعارات الهاتف" أولاً ثم أعد المحاولة.',
        },
        { status: 404 }
      );
    }

    const dispatchResult = await dispatchWebPushToSubscriptions({
      subscriptions,
      supabaseClient: client,
      payload: {
        title: 'إشعار تجريبي — نظام العيادة',
        body: 'تم ربط إشعارات الهاتف بنجاح! ستصلك تنبيهات المواعيد قبل ساعة تلقائياً.',
        url: '/appointments',
        tag: `clinic-push-test-${Date.now()}`,
      },
    });

    if (dispatchResult.sent === 0) {
      return NextResponse.json(
        {
          ok: false,
          ...dispatchResult,
          error:
            dispatchResult.deactivated > 0
              ? 'انتهت صلاحية اشتراك هذا المتصفح. أعد تفعيل إشعارات الهاتف ثم جرّب مجدداً.'
              : dispatchResult.errors[0] || 'تعذر إرسال الإشعار التجريبي للجهاز.',
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      ...dispatchResult,
    });
  } catch (error) {
    console.error('Error sending test push notification:', error);
    return NextResponse.json(
      { error: 'حدث خطأ أثناء إرسال الإشعار التجريبي.' },
      { status: 500 }
    );
  }
}
