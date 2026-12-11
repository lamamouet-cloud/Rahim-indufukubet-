import crypto from 'node:crypto';
import type { MobileMoneyProvider } from '../../src/types/game.ts';

export function isOperatorApiConfigured(
  operator: MobileMoneyProvider | string
): boolean {
  switch (operator) {
    case 'Wave':
      return Boolean(process.env.WAVE_API_KEY?.trim());
    case 'Orange Money':
      return Boolean(
        process.env.ORANGE_MONEY_CLIENT_ID?.trim() &&
          process.env.ORANGE_MONEY_CLIENT_SECRET?.trim() &&
          process.env.ORANGE_MONEY_MERCHANT_KEY?.trim()
      );
    case 'MTN Mobile Money':
      return Boolean(
        process.env.MTN_MOMO_API_USER?.trim() &&
          process.env.MTN_MOMO_API_KEY?.trim() &&
          process.env.MTN_MOMO_SUBSCRIPTION_KEY?.trim()
      );
    case 'Moov Money':
      return Boolean(
        process.env.MOOV_MONEY_API_KEY?.trim() &&
          process.env.MOOV_MONEY_MERCHANT_ID?.trim()
      );
    default:
      return false;
  }
}

export const OFFICIAL_WAVE_PAYMENT_URL =
  'https://pay.wave.com/m/M_ci_AZuHMwU5nfB4/c/ci/';
export const OFFICIAL_ORANGE_MONEY_NUMBER = '0712629007';

export interface ProviderDepositResult {
  mode: 'LIVE_API' | 'MERCHANT_LINK' | 'OPERATOR_PENDING_CONFIG';
  providerTxId: string | null;
  checkoutUrl: string | null;
  message: string;
}

/**
 * Initie une demande de dépôt réelle auprès de l'opérateur Mobile Money autorisé
 * ou via le lien marchand officiel Wave / numéro marchand Orange Money.
 * Ne crédite JAMAIS le portefeuille tant qu'un webhook signé ou une vérification admin réelle n'a pas confirmé le paiement.
 */
export async function initiateOperatorDeposit(params: {
  operator: MobileMoneyProvider;
  amountFcfa: number;
  phoneNumber: string;
  reference: string;
  appUrl: string;
}): Promise<ProviderDepositResult> {
  if (params.operator === 'Wave' && !isOperatorApiConfigured('Wave')) {
    return {
      mode: 'MERCHANT_LINK',
      providerTxId: null,
      checkoutUrl: OFFICIAL_WAVE_PAYMENT_URL,
      message: `Montant : ${params.amountFcfa.toLocaleString('fr-FR')} FCFA. Ouvre le lien officiel Wave, effectue le paiement puis reviens sur INDUFUKU pour soumettre ta référence de transaction (${params.reference}).`,
    };
  }

  if (
    params.operator === 'Orange Money' &&
    !isOperatorApiConfigured('Orange Money')
  ) {
    return {
      mode: 'MERCHANT_LINK',
      providerTxId: null,
      checkoutUrl: null,
      message: `Envoie exactement ${params.amountFcfa.toLocaleString('fr-FR')} FCFA via Orange Money au numéro ${OFFICIAL_ORANGE_MONEY_NUMBER}, puis saisis la référence de transaction et clique sur « J’ai effectué mon paiement ».`,
    };
  }

  if (!isOperatorApiConfigured(params.operator)) {
    return {
      mode: 'OPERATOR_PENDING_CONFIG',
      providerTxId: null,
      checkoutUrl: null,
      message: `Demande enregistrée (${params.reference}). Effectuez le règlement puis soumettez la référence de transaction pour vérification réelle.`,
    };
  }

  if (params.operator === 'Wave') {
    const response = await fetch('https://api.wave.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.WAVE_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: String(params.amountFcfa),
        currency: 'XOF',
        client_reference: params.reference,
        success_url: `${params.appUrl}/?deposit=pending&ref=${encodeURIComponent(params.reference)}`,
        error_url: `${params.appUrl}/?deposit=error&ref=${encodeURIComponent(params.reference)}`,
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(
        `Erreur API Wave (${response.status}): ${text.slice(0, 180)}`
      );
    }

    const data = (await response.json()) as {
      id?: string;
      wave_launch_url?: string;
    };

    return {
      mode: 'LIVE_API',
      providerTxId: data.id ?? null,
      checkoutUrl: data.wave_launch_url ?? OFFICIAL_WAVE_PAYMENT_URL,
      message:
        'Session de paiement Wave créée. Valide le paiement dans ton application Wave pour créditer ton compte.',
    };
  }

  if (params.operator === 'Orange Money') {
    const tokenRes = await fetch('https://api.orange.com/oauth/v3/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(
          `${process.env.ORANGE_MONEY_CLIENT_ID}:${process.env.ORANGE_MONEY_CLIENT_SECRET}`
        ).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });

    if (!tokenRes.ok) {
      const txt = await tokenRes.text();
      throw new Error(
        `Erreur authentification Orange Money (${tokenRes.status}): ${txt.slice(0, 160)}`
      );
    }
    const tokenPayload = (await tokenRes.json()) as { access_token?: string };
    if (!tokenPayload.access_token) {
      throw new Error('Jeton OAuth Orange Money absent dans la réponse.');
    }

    const wpRes = await fetch(
      'https://api.orange.com/orange-money-webpay/ci/v1/webpayment',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenPayload.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          merchant_key: process.env.ORANGE_MONEY_MERCHANT_KEY,
          currency: 'XOF',
          order_id: params.reference,
          amount: params.amountFcfa,
          return_url: `${params.appUrl}/?deposit=pending&ref=${encodeURIComponent(params.reference)}`,
          cancel_url: `${params.appUrl}/?deposit=cancelled&ref=${encodeURIComponent(params.reference)}`,
          notif_url: `${params.appUrl}/api/webhooks/mobile-money/orange_money`,
          lang: 'fr',
          reference: params.reference,
        }),
      }
    );

    if (!wpRes.ok) {
      const txt = await wpRes.text();
      throw new Error(
        `Erreur WebPayment Orange Money (${wpRes.status}): ${txt.slice(0, 160)}`
      );
    }

    const wpData = (await wpRes.json()) as {
      pay_token?: string;
      payment_url?: string;
    };

    return {
      mode: 'LIVE_API',
      providerTxId: wpData.pay_token ?? null,
      checkoutUrl: wpData.payment_url ?? null,
      message: wpData.payment_url
        ? 'Session Orange Money créée. Finalisez le paiement puis patientez la confirmation serveur.'
        : `Session Orange Money initialisée (${params.reference}).`,
    };
  }

  if (params.operator === 'MTN Mobile Money') {
    const baseUrl =
      process.env.MTN_MOMO_ENV === 'production'
        ? 'https://proxy.momoapi.mtn.com'
        : 'https://sandbox.momodeveloper.mtn.com';
    const tokenRes = await fetch(`${baseUrl}/collection/token/`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(
          `${process.env.MTN_MOMO_API_USER}:${process.env.MTN_MOMO_API_KEY}`
        ).toString('base64')}`,
        'Ocp-Apim-Subscription-Key': process.env.MTN_MOMO_SUBSCRIPTION_KEY!,
      },
    });
    if (!tokenRes.ok) {
      throw new Error(
        `Erreur authentification MTN MoMo (${tokenRes.status}).`
      );
    }
    const tokenData = (await tokenRes.json()) as { access_token: string };
    const xRefId = crypto.randomUUID();

    const payRes = await fetch(`${baseUrl}/collection/v1_0/requesttopay`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        'X-Reference-Id': xRefId,
        'X-Target-Environment': process.env.MTN_MOMO_ENV || 'sandbox',
        'Ocp-Apim-Subscription-Key': process.env.MTN_MOMO_SUBSCRIPTION_KEY!,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: String(params.amountFcfa),
        currency: 'XOF',
        externalId: params.reference,
        payer: {
          partyIdType: 'MSISDN',
          partyId: params.phoneNumber.replace(/\D/g, ''),
        },
        payerMessage: `Recharge INDUFUKU ${params.reference}`,
        payeeNote: params.reference,
      }),
    });

    if (!payRes.ok) {
      throw new Error(`Erreur RequestToPay MTN MoMo (${payRes.status}).`);
    }

    return {
      mode: 'LIVE_API',
      providerTxId: xRefId,
      checkoutUrl: null,
      message:
        'Demande USSD Push MTN MoMo envoyée sur votre téléphone. Confirmez avec votre code PIN.',
    };
  }

  // Moov Money : ne prétend jamais LIVE_API sans appel réel réussi
  return {
    mode: 'OPERATOR_PENDING_CONFIG',
    providerTxId: null,
    checkoutUrl: null,
    message: `Demande ${params.operator} enregistrée (${params.reference}). Effectuez le règlement via USSD *155# puis soumettez la référence opérateur pour vérification réelle.`,
  };
}

export interface ProviderPayoutResult {
  dispatched: boolean;
  providerTxId: string | null;
  statusMessage: string;
}

/**
 * Transmet un décaissement réel à l'opérateur Mobile Money uniquement si ses clés
 * serveur sont configurées et que la passerelle API accepte la requête.
 * Ne passe jamais en RETRAIT_EFFECTUE sans confirmation webhook/API ou validation admin avec référence réelle.
 */
export async function dispatchOperatorPayout(params: {
  operator: MobileMoneyProvider;
  amountFcfa: number;
  phoneNumber: string;
  reference: string;
  recipientName: string;
}): Promise<ProviderPayoutResult> {
  if (!isOperatorApiConfigured(params.operator)) {
    return {
      dispatched: false,
      providerTxId: null,
      statusMessage: `Clés API ${params.operator} non configurées : retrait maintenu en attente de traitement manuel vérifié.`,
    };
  }

  if (params.operator === 'Wave') {
    const res = await fetch('https://api.wave.com/v1/payout', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.WAVE_API_KEY}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': params.reference,
      },
      body: JSON.stringify({
        currency: 'XOF',
        receive_amount: String(params.amountFcfa),
        mobile: params.phoneNumber,
        name: params.recipientName,
        client_reference: params.reference,
      }),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(
        `Erreur transfert Wave (${res.status}): ${txt.slice(0, 160)}`
      );
    }
    const payload = (await res.json()) as { id?: string };
    return {
      dispatched: true,
      providerTxId: payload.id ?? null,
      statusMessage:
        'Ordre de transfert envoyé à Wave. En attente de confirmation finale.',
    };
  }

  if (params.operator === 'MTN Mobile Money') {
    const baseUrl =
      process.env.MTN_MOMO_ENV === 'production'
        ? 'https://proxy.momoapi.mtn.com'
        : 'https://sandbox.momodeveloper.mtn.com';
    const tokenRes = await fetch(`${baseUrl}/disbursement/token/`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(
          `${process.env.MTN_MOMO_API_USER}:${process.env.MTN_MOMO_API_KEY}`
        ).toString('base64')}`,
        'Ocp-Apim-Subscription-Key': process.env.MTN_MOMO_SUBSCRIPTION_KEY!,
      },
    });
    if (!tokenRes.ok) {
      throw new Error(
        `Erreur token décaissement MTN MoMo (${tokenRes.status}).`
      );
    }
    const tokenData = (await tokenRes.json()) as { access_token: string };
    const xRefId = crypto.randomUUID();
    const trRes = await fetch(`${baseUrl}/disbursement/v1_0/transfer`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        'X-Reference-Id': xRefId,
        'X-Target-Environment': process.env.MTN_MOMO_ENV || 'sandbox',
        'Ocp-Apim-Subscription-Key': process.env.MTN_MOMO_SUBSCRIPTION_KEY!,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: String(params.amountFcfa),
        currency: 'XOF',
        externalId: params.reference,
        payee: {
          partyIdType: 'MSISDN',
          partyId: params.phoneNumber.replace(/\D/g, ''),
        },
        payerMessage: `Retrait INDUFUKU ${params.reference}`,
        payeeNote: params.reference,
      }),
    });
    if (!trRes.ok) {
      throw new Error(`Erreur transfert MTN MoMo (${trRes.status}).`);
    }
    return {
      dispatched: true,
      providerTxId: xRefId,
      statusMessage:
        'Ordre de transfert MTN MoMo transmis. En attente de confirmation finale.',
    };
  }

  // Orange Money / Moov Money payout : nécessite validation manuelle si passerelle disbursement dédiée absente
  return {
    dispatched: false,
    providerTxId: null,
    statusMessage: `Passerelle de décaissement automatique ${params.operator} non activée : demande conservée EN_ATTENTE pour paiement manuel vérifié.`,
  };
}

export function verifyWebhookSignature(
  provider: string,
  signatureHeader: string | undefined,
  rawBody: string
): boolean {
  const secretMap: Record<string, string | undefined> = {
    wave: process.env.WAVE_WEBHOOK_SECRET,
    orange_money: process.env.ORANGE_MONEY_CLIENT_SECRET,
    mtn_momo: process.env.MTN_MOMO_API_KEY,
    moov_money: process.env.MOOV_MONEY_API_KEY,
  };
  const secret = secretMap[provider];
  if (!secret || !signatureHeader) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');

  const sigBuf = Buffer.from(signatureHeader.replace(/^sha256=/i, '').trim());
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}
