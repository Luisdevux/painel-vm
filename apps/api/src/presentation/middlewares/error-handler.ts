import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import type { ErrorResponse } from '@vmcontrol/shared';
import { ZodError } from 'zod';
import { AppError } from '../../domain/errors/app-error.js';

export function errorHandler(
  err: FastifyError | Error,
  request: FastifyRequest,
  reply: FastifyReply,
): void {
  if (err instanceof AppError) {
    const body: ErrorResponse = {
      code: err.code,
      message: err.message,
      ...(err.details !== undefined ? { details: err.details } : {}),
    };
    void reply.status(err.statusCode).send(body);
    return;
  }

  if (err instanceof ZodError) {
    const body: ErrorResponse = {
      code: 'VALIDATION_ERROR',
      message: 'Dados de entrada inválidos.',
      details: err.flatten(),
    };
    void reply.status(400).send(body);
    return;
  }

  const fastifyErr = err as FastifyError;
  if (fastifyErr.validation) {
    const body: ErrorResponse = {
      code: 'VALIDATION_ERROR',
      message: fastifyErr.message || 'Falha de validação da requisição.',
      details: fastifyErr.validation,
    };
    void reply.status(400).send(body);
    return;
  }

  if (fastifyErr.statusCode && fastifyErr.statusCode >= 400 && fastifyErr.statusCode < 500) {
    const body: ErrorResponse = {
      code: fastifyErr.statusCode === 429 ? 'PIN_LOCKED' : 'VALIDATION_ERROR',
      message: fastifyErr.message,
    };
    void reply.status(fastifyErr.statusCode).send(body);
    return;
  }

  request.log.error({ err }, 'Unhandled internal error');
  const body: ErrorResponse = {
    code: 'INTERNAL_ERROR',
    message: 'Erro interno inesperado no servidor.',
  };
  void reply.status(500).send(body);
}
