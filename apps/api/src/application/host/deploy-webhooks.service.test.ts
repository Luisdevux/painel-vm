import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { extractPushMetadata, verifyWebhookSignature } from './deploy-webhooks.service.js';

describe('DeployWebhooksService — assinatura criptográfica e metadata', () => {
  const secret = 'super-secret-webhook-token-0123456789abcdef';
  const rawBody = Buffer.from(
    JSON.stringify({ ref: 'refs/heads/main', after: 'abc1234567890', pusher: { name: 'luis' } }),
    'utf8',
  );

  it('valida assinatura GitHub X-Hub-Signature-256 corretamente e rejeita payload adulterado', () => {
    const validSig = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
    expect(
      verifyWebhookSignature({
        provider: 'github',
        secret,
        rawBody,
        headers: { 'x-hub-signature-256': validSig },
      }),
    ).toBe(true);

    expect(
      verifyWebhookSignature({
        provider: 'github',
        secret,
        rawBody: Buffer.from(`${rawBody.toString('utf8')} `),
        headers: { 'x-hub-signature-256': validSig },
      }),
    ).toBe(false);

    expect(
      verifyWebhookSignature({
        provider: 'github',
        secret,
        rawBody,
        headers: { 'x-hub-signature-256': 'sha256=deadbeef' },
      }),
    ).toBe(false);
  });

  it('valida token GitLab X-Gitlab-Token em tempo constante', () => {
    expect(
      verifyWebhookSignature({
        provider: 'gitlab',
        secret,
        rawBody,
        headers: { 'x-gitlab-token': secret },
      }),
    ).toBe(true);

    expect(
      verifyWebhookSignature({
        provider: 'gitlab',
        secret,
        rawBody,
        headers: { 'x-gitlab-token': `${secret}-wrong` },
      }),
    ).toBe(false);
  });

  it('valida provider genérico via HMAC ou token', () => {
    const validSig = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
    expect(
      verifyWebhookSignature({
        provider: 'generic',
        secret,
        rawBody,
        headers: { 'x-webhook-signature-256': validSig },
      }),
    ).toBe(true);

    expect(
      verifyWebhookSignature({
        provider: 'generic',
        secret,
        rawBody,
        headers: { 'x-webhook-token': secret },
      }),
    ).toBe(true);

    expect(
      verifyWebhookSignature({
        provider: 'generic',
        secret,
        rawBody,
        headers: {},
      }),
    ).toBe(false);
  });

  it('extrai branch, commit, pusher e ping de payloads GitHub e GitLab', () => {
    expect(
      extractPushMetadata('github', {}, { 'x-github-event': 'ping' }),
    ).toMatchObject({ isPing: true });

    expect(
      extractPushMetadata(
        'github',
        { ref: 'refs/heads/main', after: '1234567abcdef', pusher: { name: 'Luisdevux' } },
        { 'x-github-event': 'push' },
      ),
    ).toEqual({
      isPing: false,
      branch: 'main',
      commitHash: '1234567abcdef',
      pusher: 'Luisdevux',
    });

    expect(
      extractPushMetadata(
        'gitlab',
        { ref: 'refs/heads/develop', checkout_sha: 'fedcba9876543', user_username: 'luis.lopes' },
        {},
      ),
    ).toEqual({
      isPing: false,
      branch: 'develop',
      commitHash: 'fedcba9876543',
      pusher: 'luis.lopes',
    });
  });
});
