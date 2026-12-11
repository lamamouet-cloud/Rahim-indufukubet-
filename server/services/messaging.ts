import crypto from 'node:crypto';
import { db } from '../db.ts';
import { pushRealtimeEvent } from '../ws.ts';

export function isEmailProviderConfigured(): boolean {
  return Boolean(
    process.env.RESEND_API_KEY?.trim() || process.env.MAILER_WEBHOOK_URL?.trim()
  );
}

export function isWhatsAppProviderConfigured(): boolean {
  return Boolean(
    process.env.WHATSAPP_API_TOKEN?.trim() &&
      process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()
  );
}

export async function sendTransactionalEmail(params: {
  to: string;
  subject: string;
  text: string;
}): Promise<{ delivered: boolean; mode: 'resend' | 'webhook' | 'preview' }> {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail =
    process.env.MAIL_FROM?.trim() || 'INDUFUKU <no-reply@indufuku.app>';

  if (resendKey) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [params.to],
          subject: params.subject,
          text: params.text,
        }),
      });
      if (res.ok) {
        return { delivered: true, mode: 'resend' };
      }
    } catch {
      // fall through safely without throwing secrets
    }
  }

  const webhookUrl = process.env.MAILER_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: params.to,
          subject: params.subject,
          text: params.text,
        }),
      });
      if (res.ok) {
        return { delivered: true, mode: 'webhook' };
      }
    } catch {
      // ignore webhook error
    }
  }

  return { delivered: false, mode: 'preview' };
}

export async function sendWhatsAppMessage(params: {
  to: string;
  text: string;
}): Promise<{ delivered: boolean; mode: 'whatsapp_cloud' | 'not_configured' }> {
  const token = process.env.WHATSAPP_API_TOKEN?.trim();
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  if (!token || !phoneId) {
    return { delivered: false, mode: 'not_configured' };
  }

  const normalizedPhone = params.to.replace(/[^\d]/g, '');
  if (!normalizedPhone) {
    return { delivered: false, mode: 'not_configured' };
  }

  try {
    const res = await fetch(
      `https://graph.facebook.com/v20.0/${encodeURIComponent(phoneId)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: normalizedPhone,
          type: 'text',
          text: { body: params.text },
        }),
      }
    );
    return { delivered: res.ok, mode: 'whatsapp_cloud' };
  } catch {
    return { delivered: false, mode: 'whatsapp_cloud' };
  }
}

export function createNotification(params: {
  userId: string;
  type: string;
  title: string;
  message: string;
  metadata?: Record<string, unknown>;
}): string {
  const id = `NTF-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO notifications (id, user_id, type, title, message, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.userId,
    params.type,
    params.title,
    params.message,
    JSON.stringify(params.metadata ?? {}),
    now
  );

  pushRealtimeEvent(params.userId, 'notification:new', {
    id,
    type: params.type,
    title: params.title,
    message: params.message,
    createdAt: now,
  });

  return id;
}
