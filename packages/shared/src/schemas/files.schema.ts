import { z } from 'zod';

export const FileEntrySchema = z.object({
  name: z.string(),
  path: z.string(),
  isDirectory: z.boolean(),
  isSymlink: z.boolean(),
  sizeBytes: z.number().nonnegative(),
  modeOctal: z.string(),
  modifiedAt: z.string().datetime(),
  extension: z.string().nullable(),
});

export const FileListResponseSchema = z.object({
  baseDir: z.string(),
  currentPath: z.string(),
  rootMode: z.boolean(),
  parentPath: z.string().nullable(),
  entries: z.array(FileEntrySchema),
});

export const FileReadResponseSchema = z.object({
  path: z.string(),
  name: z.string(),
  sizeBytes: z.number().nonnegative(),
  isBinary: z.boolean(),
  truncated: z.boolean(),
  content: z.string(),
  modifiedAt: z.string().datetime(),
});

export const FileWriteBodySchema = z.object({
  path: z.string().min(1).max(1024),
  rootMode: z.boolean().default(false),
  content: z.string().max(5 * 1024 * 1024),
});

export const FileMkdirBodySchema = z.object({
  path: z.string().min(1).max(1024),
  rootMode: z.boolean().default(false),
});

export const FileRenameBodySchema = z.object({
  fromPath: z.string().min(1).max(1024),
  toPath: z.string().min(1).max(1024),
  rootMode: z.boolean().default(false),
});

export const FileDeleteBodySchema = z.object({
  path: z.string().min(1).max(1024),
  rootMode: z.boolean().default(false),
});

export const FileChmodBodySchema = z.object({
  path: z.string().min(1).max(1024),
  rootMode: z.boolean().default(false),
  mode: z.string().regex(/^[0-7]{3,4}$/, 'Modo octal inválido (ex: 644 ou 0755)'),
});

export const FileExtractBodySchema = z.object({
  archivePath: z.string().min(1).max(1024),
  destinationPath: z.string().max(1024).optional(),
  rootMode: z.boolean().default(false),
});

export const FileSearchMatchSchema = z.object({
  path: z.string(),
  line: z.number().int().positive(),
  preview: z.string(),
});

export const FileSearchResponseSchema = z.object({
  query: z.string(),
  rootPath: z.string(),
  matches: z.array(FileSearchMatchSchema),
  truncated: z.boolean(),
});

export const FileBatchActionSchema = z.enum(['delete', 'copy', 'move']);

export const FileBatchBodySchema = z.object({
  action: FileBatchActionSchema,
  paths: z.array(z.string().min(1).max(1024)).min(1).max(100),
  destinationDir: z.string().max(1024).optional(),
  rootMode: z.boolean().default(false),
});

export const FileBatchZipBodySchema = z.object({
  paths: z.array(z.string().min(1).max(1024)).min(1).max(100),
  rootMode: z.boolean().default(false),
});

export type FileEntry = z.infer<typeof FileEntrySchema>;
export type FileListResponse = z.infer<typeof FileListResponseSchema>;
export type FileReadResponse = z.infer<typeof FileReadResponseSchema>;
export type FileWriteBody = z.infer<typeof FileWriteBodySchema>;
export type FileMkdirBody = z.infer<typeof FileMkdirBodySchema>;
export type FileRenameBody = z.infer<typeof FileRenameBodySchema>;
export type FileDeleteBody = z.infer<typeof FileDeleteBodySchema>;
export type FileChmodBody = z.infer<typeof FileChmodBodySchema>;
export type FileExtractBody = z.infer<typeof FileExtractBodySchema>;
export type FileSearchMatch = z.infer<typeof FileSearchMatchSchema>;
export type FileSearchResponse = z.infer<typeof FileSearchResponseSchema>;
export type FileBatchAction = z.infer<typeof FileBatchActionSchema>;
export type FileBatchBody = z.infer<typeof FileBatchBodySchema>;
export type FileBatchZipBody = z.infer<typeof FileBatchZipBodySchema>;
