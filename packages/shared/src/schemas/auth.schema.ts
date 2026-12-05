import { z } from 'zod';

export const PinValueSchema = z
  .string()
  .min(6, 'O PIN deve ter no mínimo 6 caracteres')
  .max(64, 'O PIN deve ter no máximo 64 caracteres')
  .refine((val) => !/\s/.test(val), 'O PIN não pode conter espaços');

export const AuthModeSchema = z.enum(['cloudflare', 'local', 'dev']);

export const LocalPasswordSchema = z
  .string()
  .min(8, 'A senha deve ter no mínimo 8 caracteres')
  .max(128, 'A senha deve ter no máximo 128 caracteres');

export const LocalAuthStatusResponseSchema = z.object({
  authMode: AuthModeSchema,
  setupRequired: z.boolean(),
  authenticated: z.boolean(),
  email: z.string().nullable(),
});

export const LocalAuthSetupBodySchema = z.object({
  email: z.string().trim().toLowerCase().email('Informe um e-mail válido.').max(180),
  password: LocalPasswordSchema,
});

export const LocalAuthLoginBodySchema = z.object({
  email: z.string().trim().toLowerCase().email('Informe um e-mail válido.').max(180),
  password: z.string().min(1, 'Informe a senha').max(128),
});

export const LocalAuthChangePasswordBodySchema = z.object({
  currentPassword: z.string().min(1, 'Informe a senha atual').max(128),
  newPassword: LocalPasswordSchema,
});

export const LocalAuthSetUserPasswordBodySchema = z.object({
  password: LocalPasswordSchema,
});

export const AuthSessionSchema = z.object({
  authenticated: z.boolean(),
  email: z.string().email().or(z.string().min(1)),
  authMode: AuthModeSchema,
  isOwner: z.boolean().default(false),
  pinConfigured: z.boolean(),
  pinResetRequired: z.boolean().default(false),
  pinUpdatedAt: z.string().datetime().nullable().default(null),
  sudoActive: z.boolean(),
  sudoExpiresAt: z.string().datetime().nullable(),
  sudoTtlSeconds: z.number().int().positive().default(900),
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

export const AllowedEmailEntrySchema = z.object({
  email: z.string().email(),
  source: z.enum(['env', 'panel']),
  isOwner: z.boolean().default(false),
  removable: z.boolean(),
  pinConfigured: z.boolean().default(false),
  pinResetRequired: z.boolean().default(false),
  pinUpdatedAt: z.string().datetime().nullable().default(null),
  pinLockedUntil: z.string().datetime().nullable().default(null),
  hasLocalPassword: z.boolean().default(false),
});

export const CloudflareAccessSyncResultSchema = z.object({
  attempted: z.boolean(),
  synced: z.boolean(),
  appName: z.string().nullable(),
  policyName: z.string().nullable(),
  message: z.string(),
});

export const CloudflareAccessSyncStatusSchema = z.object({
  configured: z.boolean(),
  panelAppFound: z.boolean(),
  appName: z.string().nullable(),
  policyName: z.string().nullable(),
  scope: z.enum(['account', 'zone']).optional(),
  reusablePolicy: z.boolean().optional(),
});

export const AllowedEmailsResponseSchema = z.object({
  restrictionActive: z.boolean(),
  emails: z.array(AllowedEmailEntrySchema),
  cloudflareSync: CloudflareAccessSyncStatusSchema.optional(),
  lastCloudflareSync: CloudflareAccessSyncResultSchema.optional(),
});

export const AddAllowedEmailBodySchema = z.object({
  email: z.string().trim().toLowerCase().email('Informe um endereço de e-mail válido.').max(180),
  syncCloudflareAccess: z.boolean().default(true),
});

export const ResetUserPinResponseSchema = z.object({
  ok: z.boolean(),
  email: z.string().email(),
});

export type AuthMode = z.infer<typeof AuthModeSchema>;
export type AuthSession = z.infer<typeof AuthSessionSchema>;
export type SetupPinBody = z.infer<typeof SetupPinBodySchema>;
export type ChangePinBody = z.infer<typeof ChangePinBodySchema>;
export type UnlockSudoBody = z.infer<typeof UnlockSudoBodySchema>;
export type SudoStatus = z.infer<typeof SudoStatusSchema>;
export type AllowedEmailEntry = z.infer<typeof AllowedEmailEntrySchema>;
export type AllowedEmailsResponse = z.infer<typeof AllowedEmailsResponseSchema>;
export type CloudflareAccessSyncResult = z.infer<typeof CloudflareAccessSyncResultSchema>;
export type CloudflareAccessSyncStatus = z.infer<typeof CloudflareAccessSyncStatusSchema>;
export type AddAllowedEmailBody = z.infer<typeof AddAllowedEmailBodySchema>;
export type ResetUserPinResponse = z.infer<typeof ResetUserPinResponseSchema>;
export type LocalAuthStatusResponse = z.infer<typeof LocalAuthStatusResponseSchema>;
export type LocalAuthSetupBody = z.infer<typeof LocalAuthSetupBodySchema>;
export type LocalAuthLoginBody = z.infer<typeof LocalAuthLoginBodySchema>;
export type LocalAuthChangePasswordBody = z.infer<typeof LocalAuthChangePasswordBodySchema>;
export type LocalAuthSetUserPasswordBody = z.infer<typeof LocalAuthSetUserPasswordBodySchema>;
