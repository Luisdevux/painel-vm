import { z } from 'zod';

export const GitCommitSchema = z.object({
  hash: z.string(),
  shortHash: z.string(),
  author: z.string(),
  date: z.string(),
  subject: z.string(),
});

export const GitRepoSummarySchema = z.object({
  name: z.string(),
  relativePath: z.string(),
  branch: z.string(),
  remoteUrl: z.string().nullable(),
  ahead: z.number().int().nonnegative(),
  behind: z.number().int().nonnegative(),
  dirtyCount: z.number().int().nonnegative(),
  modifiedFiles: z.array(z.string()),
  lastCommit: GitCommitSchema.nullable(),
  isSelfPanel: z.boolean(),
});

export const GitRepoDetailsResponseSchema = z.object({
  repo: GitRepoSummarySchema,
  branches: z.array(z.string()),
  commits: z.array(GitCommitSchema),
  diff: z.string(),
});

export const CloneGitRepoBodySchema = z.object({
  url: z.string().trim().min(5).max(300),
  folderName: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Nome da pasta inválido'),
  branch: z.string().trim().max(80).optional(),
});

export const CheckoutGitBranchBodySchema = z.object({
  branch: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[a-zA-Z0-9._/-]+$/, 'Nome de branch inválido'),
});

export const ChangelogGroupSchema = z.object({
  category: z.string(),
  commits: z.array(GitCommitSchema),
});

export const SelfUpdateStatusResponseSchema = z.object({
  branch: z.string(),
  currentHash: z.string(),
  currentShortHash: z.string(),
  currentSubject: z.string(),
  remoteHash: z.string().nullable(),
  behindCount: z.number().int().nonnegative(),
  pendingCommits: z.array(GitCommitSchema),
  changelogGroups: z.array(ChangelogGroupSchema).optional(),
  pendingDiffStat: z.string().optional(),
  pendingFilesChanged: z.number().int().nonnegative().optional(),
  pendingInsertions: z.number().int().nonnegative().optional(),
  pendingDeletions: z.number().int().nonnegative().optional(),
  recentCommits: z.array(GitCommitSchema),
  updateRunning: z.boolean(),
  lastLog: z.string(),
  checkedAt: z.string().datetime(),
});

export const DeployWebhookProviderSchema = z.enum(['github', 'gitlab', 'generic']);

export const DeployPostActionTypeSchema = z.enum([
  'none',
  'systemd_restart',
  'k8s_rollout_restart',
  'docker_compose_up',
  'self_panel_update',
]);

export const DeployWebhookRunStatusSchema = z.enum(['running', 'success', 'failed', 'skipped']);

export const DeployWebhookViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  repoName: z.string(),
  provider: DeployWebhookProviderSchema,
  branch: z.string(),
  enabled: z.boolean(),
  postActionType: DeployPostActionTypeSchema,
  postActionTarget: z.string().nullable(),
  secretPreview: z.string(),
  webhookPath: z.string(),
  lastTriggeredAt: z.string().datetime().nullable(),
  lastStatus: z.enum(['idle', 'running', 'success', 'failed', 'skipped']),
  lastCommit: z.string().nullable(),
  lastDurationMs: z.number().int().nonnegative().nullable(),
  totalRuns: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
});

export const DeployWebhookRunSchema = z.object({
  id: z.string(),
  webhookId: z.string(),
  webhookName: z.string(),
  trigger: z.enum(['webhook', 'manual']),
  provider: DeployWebhookProviderSchema,
  branch: z.string(),
  commitHash: z.string().nullable(),
  pusher: z.string().nullable(),
  status: DeployWebhookRunStatusSchema,
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime().nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  output: z.string(),
});

export const DeployWebhooksOverviewSchema = z.object({
  webhooks: z.array(DeployWebhookViewSchema),
  runs: z.array(DeployWebhookRunSchema),
});

export const CreateDeployWebhookBodySchema = z.object({
  name: z.string().trim().min(1, 'Nome obrigatório').max(80),
  repoName: z.string().trim().min(1, 'Repositório obrigatório').max(120),
  provider: DeployWebhookProviderSchema.default('github'),
  branch: z
    .string()
    .trim()
    .min(1, 'Branch obrigatória')
    .max(120)
    .regex(/^[a-zA-Z0-9._/-]+$/, 'Nome de branch inválido')
    .default('main'),
  enabled: z.boolean().default(true),
  postActionType: DeployPostActionTypeSchema.default('none'),
  postActionTarget: z.string().trim().max(180).nullable().optional(),
});

export const UpdateDeployWebhookBodySchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  branch: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[a-zA-Z0-9._/-]+$/, 'Nome de branch inválido')
    .optional(),
  enabled: z.boolean().optional(),
  postActionType: DeployPostActionTypeSchema.optional(),
  postActionTarget: z.string().trim().max(180).nullable().optional(),
});

export const CreateDeployWebhookResponseSchema = z.object({
  webhook: DeployWebhookViewSchema,
  secret: z.string(),
});

export const RotateDeployWebhookSecretResponseSchema = z.object({
  webhook: DeployWebhookViewSchema,
  secret: z.string(),
});

export const SelfUpdateTriggerResponseSchema = z.object({
  started: z.boolean(),
  unitName: z.string(),
  message: z.string(),
});

export const SelfUpdateRollbackBodySchema = z.object({
  targetCommit: z.string().trim().regex(/^[0-9a-f]{7,40}$/i, 'Hash de commit inválido'),
});

export type GitCommit = z.infer<typeof GitCommitSchema>;
export type GitRepoSummary = z.infer<typeof GitRepoSummarySchema>;
export type GitRepoDetailsResponse = z.infer<typeof GitRepoDetailsResponseSchema>;
export type CloneGitRepoBody = z.infer<typeof CloneGitRepoBodySchema>;
export type CheckoutGitBranchBody = z.infer<typeof CheckoutGitBranchBodySchema>;
export type SelfUpdateStatusResponse = z.infer<typeof SelfUpdateStatusResponseSchema>;
export type SelfUpdateTriggerResponse = z.infer<typeof SelfUpdateTriggerResponseSchema>;
export type SelfUpdateRollbackBody = z.infer<typeof SelfUpdateRollbackBodySchema>;
export type ChangelogGroup = z.infer<typeof ChangelogGroupSchema>;
export type DeployWebhookProvider = z.infer<typeof DeployWebhookProviderSchema>;
export type DeployPostActionType = z.infer<typeof DeployPostActionTypeSchema>;
export type DeployWebhookRunStatus = z.infer<typeof DeployWebhookRunStatusSchema>;
export type DeployWebhookView = z.infer<typeof DeployWebhookViewSchema>;
export type DeployWebhookRun = z.infer<typeof DeployWebhookRunSchema>;
export type DeployWebhooksOverview = z.infer<typeof DeployWebhooksOverviewSchema>;
export type CreateDeployWebhookBody = z.infer<typeof CreateDeployWebhookBodySchema>;
export type UpdateDeployWebhookBody = z.infer<typeof UpdateDeployWebhookBodySchema>;
export type CreateDeployWebhookResponse = z.infer<typeof CreateDeployWebhookResponseSchema>;
export type RotateDeployWebhookSecretResponse = z.infer<typeof RotateDeployWebhookSecretResponseSchema>;
