import { describe, expect, it } from 'vitest';
import { formatOciCurrency, parseOciConfigSnippet } from './oci.api';

describe('oci.api helpers', () => {
  it('faz parse automático do Configuration File Preview da Oracle Cloud', () => {
    const snippet = `
[DEFAULT]
user=ocid1.user.oc1..aaaaaaaaxxxxx
fingerprint=AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99
tenancy=ocid1.tenancy.oc1..aaaaaaaayyyyy
region=sa-saopaulo-1
key_file=<path to your private keyfile>
`;
    expect(parseOciConfigSnippet(snippet)).toEqual({
      userOcid: 'ocid1.user.oc1..aaaaaaaaxxxxx',
      fingerprint: 'aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99',
      tenancyOcid: 'ocid1.tenancy.oc1..aaaaaaaayyyyy',
      region: 'sa-saopaulo-1',
    });
  });

  it('formata valores monetários corretamente', () => {
    expect(formatOciCurrency(0, 'BRL')).toContain('0,00');
    expect(formatOciCurrency(12.5, 'USD')).toContain('12,50');
  });
});
