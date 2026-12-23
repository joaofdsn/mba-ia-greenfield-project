import { request } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';

export interface PresignedResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

export interface PresignedRequestInit {
  method?: 'GET' | 'PUT' | 'HEAD';
  body?: Buffer;
  headers?: Record<string, string>;
}

/**
 * Sends a request to a presigned URL from inside the Compose network.
 *
 * Client-facing URLs are signed for `S3_PUBLIC_ENDPOINT` (e.g.
 * `localhost:9000`), which is not reachable from inside a container. The
 * request is routed to the internal endpoint (`S3_ENDPOINT`) while keeping the
 * original `Host` header — the value covered by the SigV4 signature — exactly
 * as a browser on the host machine would send it.
 */
export async function sendPresignedRequest(
  url: string,
  init: PresignedRequestInit = {},
): Promise<PresignedResponse> {
  const signed = new URL(url);
  const target = new URL(process.env.S3_ENDPOINT ?? 'http://minio:9000');

  return new Promise<PresignedResponse>((resolve, reject) => {
    const req = request(
      {
        hostname: target.hostname,
        port: target.port,
        method: init.method ?? 'GET',
        path: `${signed.pathname}${signed.search}`,
        headers: {
          ...init.headers,
          host: signed.host,
          ...(init.body !== undefined && {
            'content-length': String(init.body.length),
          }),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end(init.body);
  });
}
