import { describe, expect, it } from 'vitest';
import { ValidationError } from '../../domain/errors/app-error.js';
import {
  S3SigV4Client,
  decryptBackupBuffer,
  encryptBackupBuffer,
  isEncryptedBackupBuffer,
  parseS3CommonPrefixesXml,
  parseS3ListBucketsXml,
  parseS3ListObjectsXml,
  resolveS3EndpointUrl,
} from './s3-sigv4.client.js';

describe('S3SigV4Client & Backup AES-256-GCM', () => {
  it('gera assinatura AWS Signature V4 determinística em path-style e virtual-host', () => {
    const client = new S3SigV4Client({
      endpoint: 'https://abc123.r2.cloudflarestorage.com',
      region: 'auto',
      bucket: 'my-backups',
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      forcePathStyle: true,
    });

    const signed = client.buildSignedRequest({
      method: 'GET',
      query: { 'list-type': '2', prefix: 'vmcontrol/' },
      now: new Date('2026-11-30T03:00:00.000Z'),
    });

    expect(signed.url).toBe(
      'https://abc123.r2.cloudflarestorage.com/my-backups?list-type=2&prefix=vmcontrol%2F',
    );
    expect(signed.headers['x-amz-date']).toBe('20261130T030000Z');
    expect(signed.headers.Authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20261130\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
  });

  it('faz parse de resposta XML ListObjectsV2 corretamente', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult>
  <Contents>
    <Key>vmcontrol/k3s-2026-11-30.db.gz.enc</Key>
    <LastModified>2026-11-30T03:01:02.000Z</LastModified>
    <Size>123456</Size>
  </Contents>
  <Contents>
    <Key>vmcontrol/app&amp;data.tar.gz</Key>
    <LastModified>2026-11-29T03:01:02.000Z</LastModified>
    <Size>999</Size>
  </Contents>
</ListBucketResult>`;

    const items = parseS3ListObjectsXml(xml);
    expect(items).toEqual([
      {
        key: 'vmcontrol/k3s-2026-11-30.db.gz.enc',
        sizeBytes: 123456,
        lastModified: '2026-11-30T03:01:02.000Z',
      },
      {
        key: 'vmcontrol/app&data.tar.gz',
        sizeBytes: 999,
        lastModified: '2026-11-29T03:01:02.000Z',
      },
    ]);
  });

  it('criptografa e descriptografa artefatos de backup com AES-256-GCM e detecta senha errada', () => {
    const plain = Buffer.from('conteudo-tar-gz-secreto-do-cluster-k3s', 'utf8');
    const enc = encryptBackupBuffer(plain, 'minha-senha-super-segura');
    expect(isEncryptedBackupBuffer(enc)).toBe(true);
    expect(enc.includes(plain)).toBe(false);

    const restored = decryptBackupBuffer(enc, 'minha-senha-super-segura');
    expect(restored.equals(plain)).toBe(true);

    expect(() => decryptBackupBuffer(enc, 'senha-errada')).toThrow(ValidationError);
  });

  it('bloqueia endpoints SSRF (loopback/metadata) e decodifica entidades XML sem double-unescape', () => {
    expect(
      () =>
        new S3SigV4Client({
          endpoint: 'http://127.0.0.1:9000',
          region: 'auto',
          bucket: 'test',
          accessKeyId: 'AKIA123',
          secretAccessKey: 'SECRET123',
          forcePathStyle: true,
        }),
    ).toThrow(ValidationError);

    const xml = `<ListBucketResult><Contents><Key>a&amp;lt;b&#39;c</Key><Size>10</Size></Contents></ListBucketResult>`;
    const items = parseS3ListObjectsXml(xml);
    expect(items[0]?.key).toBe("a&lt;b'c");
  });

  it('normaliza endpoint Garage (host, porta e SSL), parseia pastas/buckets e gera Presigned URL SigV4', () => {
    expect(resolveS3EndpointUrl('s3.faculdade.edu.br', true, 3900)).toBe(
      'https://s3.faculdade.edu.br:3900',
    );
    expect(resolveS3EndpointUrl('s3.faculdade.edu.br', false, 3900)).toBe(
      'http://s3.faculdade.edu.br:3900',
    );
    expect(resolveS3EndpointUrl('https://s3.faculdade.edu.br:443', true, 443)).toBe(
      'https://s3.faculdade.edu.br',
    );

    const listXml = `<ListBucketResult>
      <CommonPrefixes><Prefix>imagens/</Prefix></CommonPrefixes>
      <CommonPrefixes><Prefix>docs/</Prefix></CommonPrefixes>
      <Contents><Key>foto.png</Key><Size>2048</Size><ETag>&quot;abc123&quot;</ETag></Contents>
    </ListBucketResult>`;
    expect(parseS3CommonPrefixesXml(listXml)).toEqual(['imagens/', 'docs/']);
    expect(parseS3ListObjectsXml(listXml)[0]?.etag).toBe('abc123');

    const bucketsXml = `<ListAllMyBucketsResult><Buckets>
      <Bucket><Name>rotardv-prod</Name></Bucket>
      <Bucket><Name>backups</Name></Bucket>
    </Buckets></ListAllMyBucketsResult>`;
    expect(parseS3ListBucketsXml(bucketsXml)).toEqual(['backups', 'rotardv-prod']);

    const client = new S3SigV4Client({
      endpoint: 'https://s3.faculdade.edu.br:3900',
      region: 'garage',
      bucket: 'rotardv',
      accessKeyId: 'GK1234567890',
      secretAccessKey: 'super-secret-garage-key',
      forcePathStyle: true,
    });
    const presigned = client.buildPresignedGetUrl(
      'notas/comprovante 01.pdf',
      900,
      new Date('2026-12-04T15:00:00.000Z'),
    );
    expect(presigned.url).toContain(
      'https://s3.faculdade.edu.br:3900/rotardv/notas/comprovante%2001.pdf?',
    );
    expect(presigned.url).toContain('X-Amz-Algorithm=AWS4-HMAC-SHA256');
    expect(presigned.url).toContain('X-Amz-Credential=GK1234567890%2F20261204%2Fgarage%2Fs3%2Faws4_request');
    expect(presigned.url).toContain('X-Amz-Expires=900');
    expect(presigned.url).toMatch(/&X-Amz-Signature=[0-9a-f]{64}$/);
    expect(presigned.expiresAt).toBe('2026-12-04T15:15:00.000Z');
  });
});
