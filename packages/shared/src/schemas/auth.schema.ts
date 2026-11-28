import { z } from 'zod';

export const PinValueSchema = z
  .string()
  .min(6, 'O PIN deve ter no mínimo 6 caracteres')
  .max(64, 'O PIN deve ter no máximo 64 caracteres')
  .refine((val) => !/\s/.test(val), 'O PIN não pode conter espaços');

export const AuthModeSchema = z.enum(['cloudflare', 'dev']);

export const AuthSessionSchema = z.object({
  authenticated: z.boolean(),
  email: z.string().email().or(z.string().min(1)),
  authMode: AuthModeSchema,
  pinConfigured: z.boolean(),
  sudoActive: z.boolean(),
  sudoExpiresAt: z.string().datetime().nullable(),
});

export const SetupPinBodySchema = z.object({
  pin: PinValueSchema,
});

export const ChangePinBodySchema = z.object({
  currentPin: z.string().min(1),
  newPin: PinValueSchema,
});

export const UnlockSudoBodySchema = z.object({
  pin: z.string().min(1, 'Informe o PIN'),
});

export const SudoStatusSchema = z.object({
  active: z.boolean(),
  expiresAt: z.string().datetime().nullable(),
  ttlSeconds: z.number().int().nonnegative(),
});

export type AuthMode = z.infer<typeof AuthModeSchema>;
export type AuthSession = z.infer<typeof AuthSessionSchema>;
export type SetupPinBody = z.infer<typeof SetupPinBodySchema>;
export type ChangePinBody = z.infer<typeof ChangePinBodySchema>;
export type UnlockSudoBody = z.infer<typeof UnlockSudoBodySchema>;
export type SudoStatus = z.infer<typeof SudoStatusSchema>;
