import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  assertValidOciHost,
  computeOciKeyFingerprint,
  generateOciRsaKeypair,
  signOciRequest,
} from './oci-signer.client.js';

describe('oci-signer.client — OCI Request Signing v1 (RSA-SHA256)', () => {
  it('gera par RSA-2048 válido e calcula fingerprint consistente entre chave privada e pública', () => {
    const kp = generateOciRsaKeypair();
    expect(kp.publicKeyPem).toContain('BEGIN PUBLIC KEY');
    expect(kp.privateKeyPem).toContain('BEGIN PRIVATE KEY');
    expect(kp.fingerprint).toMatch(/^(?:[0-9a-f]{2}:){15}[0-9a-f]{2}$/);
    expect(computeOciKeyFingerprint(kp.privateKeyPem)).toBe(kp.fingerprint);
    expect(computeOciKeyFingerprint(kp.publicKeyPem)).toBe(kp.fingerprint);
  });

  it('assina requisição GET e POST conforme spec OCI v1 e assinatura verifica criptograficamente', () => {
    const kp = generateOciRsaKeypair();
    const creds = {
      tenancyOcid: 'ocid1.tenancy.oc1..aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      userOcid: 'ocid1.user.oc1..bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      fingerprint: kp.fingerprint,
      region: 'sa-saopaulo-1',
      privateKeyPem: kp.privateKeyPem,
    };
    const now = new Date('2026-12-14T12:00:00.000Z');
    const body = JSON.stringify({ tenantId: creds.tenancyOcid, granularity: 'DAILY' });

    const postHeaders = signOciRequest({
      method: 'POST',
      host: 'usageapi.sa-saopaulo-1.oci.oraclecloud.com',
      pathWithQuery: '/20200107/usage',
      body,
      credentials: creds,
      now,
    });

    expect(postHeaders['x-content-sha256']).toBe(
      crypto.createHash('sha256').update(body, 'utf8').digest('base64'),
    );
    expect(postHeaders['content-length']).toBe(String(Buffer.byteLength(body, 'utf8')));
    expect(postHeaders.authorization).toContain('Signature version="1"');
    expect(postHeaders.authorization).toContain(
      'headers="date (request-target) host x-content-sha256 content-type content-length"',
    );

    const sigMatch = /signature="([^"]+)"/.exec(postHeaders.authorization);
    expect(sigMatch?.[1]).toBeTruthy();

    const expectedSigningString = [
      `date: ${now.toUTCString()}`,
      `(request-target): post /20200107/usage`,
      `host: usageapi.sa-saopaulo-1.oci.oraclecloud.com`,
      `x-content-sha256: ${postHeaders['x-content-sha256']}`,
      `content-type: application/json`,
      `content-length: ${postHeaders['content-length']}`,
    ].join('\n');

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(expectedSigningString, 'utf8');
    verifier.end();
    expect(verifier.verify(kp.publicKeyPem, sigMatch![1]!, 'base64')).toBe(true);

    const getHeaders = signOciRequest({
      method: 'GET',
      host: 'identity.sa-saopaulo-1.oraclecloud.com',
      pathWithQuery: `/20160918/tenancies/${creds.tenancyOcid}`,
      credentials: creds,
      now,
    });
    expect(getHeaders.authorization).toContain('headers="date (request-target) host"');
    expect(getHeaders['x-content-sha256']).toBeUndefined();
  });

  it('bloqueia hosts fora do padrão *.oraclecloud.com (anti-SSRF)', () => {
    expect(assertValidOciHost('usageapi.sa-saopaulo-1.oci.oraclecloud.com')).toBe(
      'usageapi.sa-saopaulo-1.oci.oraclecloud.com',
    );
    expect(assertValidOciHost('iaas.us-ashburn-1.oraclecloud.com')).toBe(
      'iaas.us-ashburn-1.oraclecloud.com',
    );
    expect(() => assertValidOciHost('169.254.169.254')).toThrow(/não permitido/);
    expect(() => assertValidOciHost('evil.example.com')).toThrow(/não permitido/);
    expect(() => assertValidOciHost('usageapi.sa-saopaulo-1.oci.oraclecloud.com.evil.com')).toThrow(
      /não permitido/,
    );
  });
});
