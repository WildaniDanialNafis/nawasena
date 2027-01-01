/**
 * Midtrans retries notification deliveries more often when our endpoint returns
 * 503. Network failures, timeouts, throttling and provider 5xx are transient.
 * Authentication/request 4xx are not classified as transient.
 */
export function isRetryableMidtransStatusCode(statusCode: number): boolean {
  return statusCode === 0
    || statusCode === 408
    || statusCode === 425
    || statusCode === 429
    || statusCode >= 500;
}
