export interface ApiErrorMetadata {
  requestId?: string;
  retryAfterSeconds?: number;
  retryable?: boolean;
  outcomeUnknown?: boolean;
}
/** Existing constructor remains compatible; infrastructure metadata is optional. */
export class ApiError extends Error {
  requestId?: string;
  retryAfterSeconds?: number;
  retryable?: boolean;
  outcomeUnknown?: boolean;
  constructor(public status: number, public code: string, message?: string, metadata: ApiErrorMetadata = {}) {
    super(message ?? code);
    this.name = 'ApiError';
    Object.assign(this, metadata);
  }
}
