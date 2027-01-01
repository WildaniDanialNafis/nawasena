import { NextResponse } from "next/server";
import {
  findPaymentByOrderId,
  getMidtransConfig,
  isPaymentTableMissing,
  MidtransStatusApiError,
  syncPaymentWithMidtrans,
  verifyNotificationSignature,
} from "../_lib";

export async function POST(request: Request) {
  let payload: unknown;
  try { payload = await request.json(); } catch {
    return NextResponse.json({ success: false, message: "Body not valid JSON." }, { status: 400 });
  }
  if (!payload || typeof payload !== "object") {
    return NextResponse.json({ success: false, message: "Invalid notification payload." }, { status: 400 });
  }

  let config;
  try { config = getMidtransConfig(); } catch {
    return NextResponse.json({ success: false, message: "Midtrans is not configured." }, { status: 503 });
  }
  const notification = payload as {
    order_id?: unknown;
    status_code?: unknown;
    gross_amount?: unknown;
    signature_key?: unknown;
    merchant_id?: unknown;
  };
  if (!verifyNotificationSignature(notification, config.signatureSecretKey)) {
    return NextResponse.json({ success: false, message: "Invalid notification signature." }, { status: 403 });
  }
  if (typeof notification.merchant_id !== "string" || notification.merchant_id !== config.merchantId) {
    return NextResponse.json({ success: false, message: "Merchant ID missing or mismatched." }, { status: 403 });
  }
  if (typeof notification.order_id !== "string") {
    return NextResponse.json({ success: false, message: "Missing order ID." }, { status: 400 });
  }

  try {
    const payment = await findPaymentByOrderId(notification.order_id);
    if (!payment) return NextResponse.json({ success: false, message: "Unknown order ID." }, { status: 404 });
    if (Math.abs(Number(notification.gross_amount) - Number(payment.amount)) > 0.001) {
      return NextResponse.json({ success: false, message: "Amount mismatch." }, { status: 400 });
    }
    // Re-fetch authoritative status instead of trusting the notification's status fields alone.
    const updated = await syncPaymentWithMidtrans(notification.order_id);
    return NextResponse.json({ success: true, order_id: updated.order_id, status: updated.status });
  } catch (error) {
    if (isPaymentTableMissing(error)) {
      return NextResponse.json({ success: false, message: "Payment table is not initialized." }, { status: 503 });
    }
    if (error instanceof MidtransStatusApiError && error.retryable) {
      console.error("POST /payment/notification upstream status lookup failed", {
        statusCode: error.statusCode,
        retryable: true,
      });
      return NextResponse.json({ success: false, message: "Payment provider is temporarily unavailable; retry notification." }, { status: 503 });
    }
    console.error("POST /payment/notification failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ success: false, message: "Notification could not be processed." }, { status: 500 });
  }
}
