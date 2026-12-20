import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabasePublicConfig } from '@/lib/supabase/config';
import { getAuthenticatedServerUser } from '@/lib/supabase/server';
import { isSameOriginRequest } from '@/lib/whatsapp-server';
import {
  getAdminSupabaseClient,
  getWebPushEnvConfig,
  isMissingPushInfrastructureError,
  isValidPushEndpointUrl,
} from '@/lib/push-server';

const subscribeBodySchema = z.object({
  endpoint: z.string().trim().url('رابط الاشتراك غير صالح').max(2048),
  keys: z.object({
    p256dh: z.string().trim().min(16, 'مفتاح التشفير p256dh غير صالح').max(512),
    auth: z.string().trim().min(8, 'مفتاح المصادقة auth غير صالح').max(256),
  }),
  deviceLabel: z.string().trim().max(120).optional(),
});

const unsubscribeBodySchema = z.object({
  endpoint: z.string().trim().url('رابط الاشتراك غير صالح').max(2048),
});

export async function GET(request: NextRequest) {
  const envConfig = getWebPushEnvConfig();
  const supabaseConfig = getSupabasePublicConfig();

  if (!supabaseConfig) {
    return NextResponse.json({
      supabaseConfigured: false,
      isPushConfigured: envConfig.isPushReady,
      publicKey: envConfig.publicKey,
      hasCronSecret: envConfig.hasCronSecret,
      hasServiceRoleKey: envConfig.hasServiceRoleKey,
      dbReady: false,
      isCurrentEndpointSubscribed: false,
      activeSubscriptionsCount: 0,
    });
  }

  const { supabase: authClient, user } = await getAuthenticatedServerUser();
  if (!user) {
    return NextResponse.json(
      { error: 'غير مصرح. يرجى تسجيل الدخول أولاً.' },
      { status: 401 }
    );
  }

  const client = getAdminSupabaseClient() ?? authClient;
  if (!client) {
    return NextResponse.json(
      { error: 'تعذر تهيئة اتصال قاعدة البيانات.' },
      { status: 503 }
    );
  }

  const endpointParam = request.nextUrl.searchParams.get('endpoint')?.trim() || '';

  try {
    const [countRes, endpointRes] = await Promise.all([
      client
        .from('push_subscriptions')
        .select('id', { count: 'exact', head: true })
        .eq('is_active', true),
      endpointParam
        ? client
            .from('push_subscriptions')
            .select('id, is_active')
            .eq('endpoint', endpointParam)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    if (isMissingPushInfrastructureError(countRes.error) || isMissingPushInfrastructureError(endpointRes.error)) {
      return NextResponse.json({
        supabaseConfigured: true,
        isPushConfigured: envConfig.isPushReady,
        publicKey: envConfig.publicKey,
        hasCronSecret: envConfig.hasCronSecret,
        hasServiceRoleKey: envConfig.hasServiceRoleKey,
        dbReady: false,
        isCurrentEndpointSubscribed: false,
        activeSubscriptionsCount: 0,
      });
    }

    if (countRes.error) throw countRes.error;
    if (endpointRes.error) throw endpointRes.error;

    return NextResponse.json({
      supabaseConfigured: true,
      isPushConfigured: envConfig.isPushReady,
      publicKey: envConfig.publicKey,
      hasCronSecret: envConfig.hasCronSecret,
      hasServiceRoleKey: envConfig.hasServiceRoleKey,
      dbReady: true,
      isCurrentEndpointSubscribed: Boolean(endpointRes.data?.is_active),
      activeSubscriptionsCount: countRes.count ?? 0,
    });
  } catch (error) {
    console.error('Error reading push subscription status:', error);
    return NextResponse.json(
      { error: 'تعذر التحقق من حالة اشتراكات الإشعارات.' },
      { status: 500 }
    );
  }
}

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

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'صيغة JSON غير صالحة.' }, { status: 400 });
  }

  const parsed = subscribeBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'بيانات الاشتراك غير صالحة.' },
      { status: 400 }
    );
  }

  if (!isValidPushEndpointUrl(parsed.data.endpoint)) {
    return NextResponse.json(
      { error: 'رابط خدمة الإشعارات (endpoint) غير مدعوم أو غير آمن.' },
      { status: 400 }
    );
  }

  const client = getAdminSupabaseClient() ?? authClient;
  if (!client) {
    return NextResponse.json(
      { error: 'تعذر الاتصال بقاعدة البيانات لحفظ الاشتراك.' },
      { status: 503 }
    );
  }

  const nowIso = new Date().toISOString();
  const userAgent = (request.headers.get('user-agent') || '').slice(0, 300) || null;

  try {
    const { data, error } = await client
      .from('push_subscriptions')
      .upsert(
        {
          user_id: user.id,
          endpoint: parsed.data.endpoint,
          p256dh: parsed.data.keys.p256dh,
          auth: parsed.data.keys.auth,
          user_agent: userAgent,
          device_label: parsed.data.deviceLabel || null,
          is_active: true,
          last_error: null,
          updated_at: nowIso,
        },
        { onConflict: 'endpoint' }
      )
      .select('id, is_active, updated_at')
      .single();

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

    return NextResponse.json({
      ok: true,
      subscription: data,
    });
  } catch (error) {
    console.error('Error saving push subscription:', error);
    return NextResponse.json(
      { error: 'تعذر حفظ اشتراك إشعارات الجهاز في قاعدة البيانات.' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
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

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'صيغة JSON غير صالحة.' }, { status: 400 });
  }

  const parsed = unsubscribeBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'رابط الاشتراك غير صالح.' },
      { status: 400 }
    );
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
      .update({
        is_active: false,
        updated_at: new Date().toISOString(),
      })
      .eq('endpoint', parsed.data.endpoint);

    if (!adminClient) {
      query = query.eq('user_id', user.id);
    }

    const { error } = await query;

    if (error) {
      if (isMissingPushInfrastructureError(error)) {
        return NextResponse.json({ ok: true });
      }
      throw error;
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Error removing push subscription:', error);
    return NextResponse.json(
      { error: 'تعذر إلغاء اشتراك إشعارات الجهاز.' },
      { status: 500 }
    );
  }
}
