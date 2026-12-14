import { z } from 'zod';

export const BM_ERROR_CODES = [
  'NOT_FOUND',
  'AMBIGUOUS',
  'ALREADY_EXISTS',
  'REVISION_CONFLICT',
  'INVALID_ARGUMENTS',
  'OUTSIDE_PROJECT',
  'LOCKED',
  'UNSUPPORTED',
  'FORBIDDEN',
  'PARTIAL_FAILURE',
  'OUTCOME_UNKNOWN',
  'UNAVAILABLE',
  'PROJECT_NOT_FOUND',
  'VALIDATION_ERROR',
  'CONNECTION_FAILED',
  'AUTH_REQUIRED',
  'SESSION_EXPIRED',
  'INTERNAL_ERROR',
] as const;

export type BmErrorCode = (typeof BM_ERROR_CODES)[number];

export const StudioErrorPayloadSchema = z.object({
  code: z.enum(BM_ERROR_CODES),
  message: z.string(),
  tryInstead: z.string().optional(),
  currentChecksum: z.string().optional(),
  details: z.record(z.unknown()).optional(),
});

export type StudioErrorPayload = z.infer<typeof StudioErrorPayloadSchema>;

export function errorCodeToHttpStatus(code: BmErrorCode): number {
  switch (code) {
    case 'NOT_FOUND':
    case 'PROJECT_NOT_FOUND':
      return 404;
    case 'ALREADY_EXISTS':
    case 'REVISION_CONFLICT':
    case 'LOCKED':
      return 409;
    case 'INVALID_ARGUMENTS':
    case 'OUTSIDE_PROJECT':
    case 'VALIDATION_ERROR':
    case 'AMBIGUOUS':
      return 400;
    case 'AUTH_REQUIRED':
      return 401;
    case 'FORBIDDEN':
      return 403;
    case 'UNSUPPORTED':
      return 422;
    case 'PARTIAL_FAILURE':
      return 207;
    case 'CONNECTION_FAILED':
    case 'UNAVAILABLE':
    case 'SESSION_EXPIRED':
      return 502;
    case 'OUTCOME_UNKNOWN':
    case 'INTERNAL_ERROR':
      return 500;
  }
}

export class StudioError extends Error {
  readonly code: BmErrorCode;
  readonly httpStatus: number;
  readonly tryInstead?: string;
  readonly currentChecksum?: string;
  readonly details?: Record<string, unknown>;

  constructor(params: {
    code: BmErrorCode;
    message: string;
    httpStatus?: number;
    tryInstead?: string;
    currentChecksum?: string;
    details?: Record<string, unknown>;
    cause?: unknown;
  }) {
    super(params.message, { cause: params.cause });
    this.name = 'StudioError';
    this.code = params.code;
    this.httpStatus = params.httpStatus ?? errorCodeToHttpStatus(params.code);
    this.tryInstead = params.tryInstead;
    this.currentChecksum = params.currentChecksum;
    this.details = params.details;
  }

  toPayload(): StudioErrorPayload {
    return {
      code: this.code,
      message: this.message,
      ...(this.tryInstead ? { tryInstead: this.tryInstead } : {}),
      ...(this.currentChecksum ? { currentChecksum: this.currentChecksum } : {}),
      ...(this.details ? { details: this.details } : {}),
    };
  }
}
