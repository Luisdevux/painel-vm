const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Faz parse de e-mails separados por vírgula, ponto e vírgula ou espaço.
 * Remove duplicados e separa válidos de inválidos.
 */
export function parseAccessEmails(text: string): { emails: string[]; invalid: string[] } {
  const items = [...new Set(text.split(/[\s,;]+/).filter(Boolean).map((s) => s.toLowerCase()))];
  return {
    emails: items.filter((s) => EMAIL_PATTERN.test(s)),
    invalid: items.filter((s) => !EMAIL_PATTERN.test(s)),
  };
}
