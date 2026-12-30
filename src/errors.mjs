export class AppError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'AppError';
    this.status = options.status ?? 500;
    this.code = options.code ?? 'INTERNAL_ERROR';
    this.details = options.details;
    this.cause = options.cause;
  }
}

export function errorPayload(error) {
  if (error instanceof AppError) {
    return {
      status: error.status,
      body: {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
        },
      },
    };
  }
  return {
    status: 500,
    body: {
      error: {
        code: 'INTERNAL_ERROR',
        message: '本地服务发生了未预期的错误。',
      },
    },
  };
}

export function errorMessage(error) {
  if (!error) return '未知错误';
  if (error.name === 'TimeoutError') return '上游响应超时';
  return error.message || String(error);
}
