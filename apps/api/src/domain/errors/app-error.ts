import type { ErrorCode } from '@vmcontrol/shared';

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly details?: unknown;

  constructor(statusCode: number, code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super(400, 'VALIDATION_ERROR', message, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Autenticação Cloudflare Access ausente ou inválida.') {
    super(401, 'UNAUTHORIZED', message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Acesso negado.') {
    super(403, 'FORBIDDEN', message);
  }
}

export class SudoRequiredError extends AppError {
  constructor(message = 'Esta operação crítica exige desbloqueio via PIN (modo elevado).') {
    super(403, 'SUDO_REQUIRED', message);
  }
}

export class PinNotConfiguredError extends AppError {
  constructor(message = 'Configure o PIN de segurança antes de usar o modo elevado.') {
    super(409, 'PIN_NOT_CONFIGURED', message);
  }
}

export class PinLockedError extends AppError {
  constructor(retryAfterSeconds: number) {
    super(
      429,
      'PIN_LOCKED',
      `Muitas tentativas incorretas de PIN. Tente novamente em ${Math.ceil(retryAfterSeconds / 60)} min.`,
      { retryAfterSeconds },
    );
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Recurso não encontrado.') {
    super(404, 'NOT_FOUND', message);
  }
}

export class PathDeniedError extends AppError {
  constructor(message = 'Caminho fora do escopo permitido ou protegido.') {
    super(403, 'PATH_DENIED', message);
  }
}

export class CommandDeniedError extends AppError {
  constructor(message = 'Comando não autorizado pela política de segurança.') {
    super(403, 'COMMAND_DENIED', message);
  }
}

export class CommandFailedError extends AppError {
  constructor(message: string, details?: unknown) {
    super(500, 'COMMAND_FAILED', message, details);
  }
}

export class DbUnavailableError extends AppError {
  constructor(message = 'MongoDB Atlas indisponível no momento.') {
    super(503, 'DB_UNAVAILABLE', message);
  }
}
