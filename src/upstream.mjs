import { AppError, errorMessage } from './errors.mjs';

export class HostPolicy {
  constructor({ allowedHosts = ['girigirilove.com'], allowHttp = false, allowAnyPort = false } = {}) {
    this.allowedHosts = allowedHosts.map((host) => host.toLowerCase());
    this.allowHttp = allowHttp;
    this.allowAnyPort = allowAnyPort;
  }

  check(input) {
    let url;
    try {
      url = new URL(input);
    } catch {
      throw new AppError('这不是一个有效的网址。', { status: 400, code: 'INVALID_URL' });
    }
    const allowedProtocols = this.allowHttp ? ['http:', 'https:'] : ['https:'];
    if (!allowedProtocols.includes(url.protocol)) {
      throw new AppError('只支持 HTTPS 播放地址。', { status: 400, code: 'HOST_NOT_ALLOWED' });
    }
    if (url.username || url.password) {
      throw new AppError('播放地址不能包含用户名或密码。', { status: 400, code: 'HOST_NOT_ALLOWED' });
    }
    const hostname = url.hostname.toLowerCase();
    const hostOk = this.allowedHosts.some(
      (allowed) => hostname === allowed || hostname.endsWith(`.${allowed}`),
    );
    if (!hostOk) {
      throw new AppError('这个域名不在允许列表中。', {
        status: 400,
        code: 'HOST_NOT_ALLOWED',
        details: { hostname, allowedHosts: this.allowedHosts },
      });
    }
    if (!this.allowAnyPort && url.port && url.port !== '443') {
      throw new AppError('播放地址使用了不受支持的端口。', { status: 400, code: 'HOST_NOT_ALLOWED' });
    }
    return url;
  }
}

function describeNetworkError(error, url, externalSignal) {
  if (externalSignal?.aborted) {
    return new AppError('请求已取消。', { status: 499, code: 'ABORTED', cause: error });
  }
  if (error?.name === 'TimeoutError') {
    return new AppError('上游响应超时，请稍后重试。', {
      status: 504,
      code: 'UPSTREAM_TIMEOUT',
      details: { url },
      cause: error,
    });
  }
  const cause = error?.cause?.code || error?.code || '';
  return new AppError('无法连接上游服务器，请检查网络或稍后重试。', {
    status: 502,
    code: 'UPSTREAM_UNREACHABLE',
    details: { url, cause },
    cause: error,
  });
}

/**
 * Fetch with manual redirect handling, host validation on every hop, and a
 * timeout that also covers reading the response body.
 */
export async function safeFetch(
  input,
  { policy, headers = {}, timeoutMs = 30_000, maxRedirects = 4, signal, fetchImpl = fetch } = {},
) {
  if (!policy) throw new Error('safeFetch requires a host policy');
  let current = policy.check(input).href;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    let response;
    try {
      response = await fetchImpl(current, {
        method: 'GET',
        redirect: 'manual',
        headers,
        signal: combined,
      });
    } catch (error) {
      throw describeNetworkError(error, current, signal);
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) {
        throw new AppError('上游返回了一个没有目标地址的跳转。', {
          status: 502,
          code: 'UPSTREAM_REDIRECT',
        });
      }
      let next;
      try {
        next = new URL(location, current).href;
      } catch {
        throw new AppError('上游返回了无效的跳转地址。', {
          status: 502,
          code: 'UPSTREAM_REDIRECT',
        });
      }
      policy.check(next);
      try {
        await response.body?.cancel();
      } catch {
        // Nothing to clean up if the body was already empty.
      }
      current = next;
      continue;
    }
    return response;
  }
  throw new AppError('上游重定向次数过多。', { status: 502, code: 'UPSTREAM_REDIRECT' });
}

export async function fetchText(input, { policy, headers, timeoutMs = 20_000, fetchImpl, maxBytes = 6_000_000 } = {}) {
  const response = await safeFetch(input, { policy, headers, timeoutMs, fetchImpl });
  if (!response.ok) {
    try {
      await response.body?.cancel();
    } catch {
      // Ignore cleanup errors on a failed response.
    }
    throw new AppError(`上游返回 HTTP ${response.status}。`, {
      status: 502,
      code: 'UPSTREAM_HTTP',
      details: { upstreamStatus: response.status },
    });
  }
  let text;
  try {
    text = await response.text();
  } catch (error) {
    throw describeNetworkError(error, response.url || input);
  }
  if (text.length > maxBytes) {
    throw new AppError('上游返回的文本过大，已停止读取。', {
      status: 502,
      code: 'UPSTREAM_TOO_LARGE',
    });
  }
  return {
    text,
    url: response.url || input,
    contentType: response.headers.get('content-type') || '',
  };
}

export function publicErrorText(error) {
  return errorMessage(error);
}
