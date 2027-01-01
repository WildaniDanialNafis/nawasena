import {NextResponse} from "next/server";
import {d1All,d1Batch,d1Statement} from "@/lib/d1";
import {getRequestD1} from "@/lib/d1-context";
import {adminHasPermission,getCurrentAdmin} from "@/lib/admin-auth";
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
type Reservation={id:number;user_id:number;guest_name:string;guest_email:string;room_id:number;room_name:string;room_type:string;capacity:number;check_in:string;check_out:string;status:string;created_at:string;order_id:string|null;payment_amount:number|null;payment_status:string|null;payment_type:string|null;provider_status:string|null;paid_at:string|null};
type Existing={id:number;status:string;financial_hold:number};
export async function GET(request:Request){void request.url;try{
 const admin=await getCurrentAdmin();if(!admin)return json({success:false,message:"Silakan masuk sebagai admin."},401);
 if(!adminHasPermission(admin,"reservations.view"))return json({success:false,message:"Permission tidak mencukupi."},403);
 const db=await getRequestD1();
 const reservations=await d1All<Reservation>(db,`SELECT b.id,b.user_id,u.name AS guest_name,u.email AS guest_email,b.room_id,r.name AS room_name,r.type AS room_type,r.capacity,b.check_in,b.check_out,b.status,b.created_at,
 p.order_id,p.amount AS payment_amount,p.status AS payment_status,p.payment_type,p.provider_status,p.paid_at
 FROM bookings b INNER JOIN users u ON u.id=b.user_id INNER JOIN rooms r ON r.id=b.room_id
 LEFT JOIN payment_transactions p ON p.id=(SELECT MAX(pt.id) FROM payment_transactions pt WHERE pt.booking_id=b.id)
 ORDER BY b.created_at DESC,b.id DESC LIMIT 500`);
 return json({success:true,reservations,can_cancel:adminHasPermission(admin,"reservations.cancel")});
}catch(error){console.error("GET /api/admin/reservations failed:",error);return json({success:false,message:"Daftar reservasi belum dapat dimuat."},500);}}
export async function PATCH(request:Request){try{
 const admin=await getCurrentAdmin();if(!admin)return json({success:false,message:"Silakan masuk sebagai admin."},401);
 if(!adminHasPermission(admin,"reservations.cancel"))return json({success:false,message:"Permission tidak mencukupi."},403);
 let body:unknown;try{body=await request.json();}catch{return json({success:false,message:"Permintaan tidak valid."},400);}
 if(!body||typeof body!=="object"||Array.isArray(body))return json({success:false,message:"Permintaan tidak valid."},400);
 const input=body as Record<string,unknown>,reason=typeof input.reason==="string"?input.reason.trim():"";
 if(reason.length>500)return json({success:false,message:"Alasan pembatalan maksimal 500 karakter."},400);
 const raw=Array.isArray(input.ids)?input.ids:[input.id];
 if(!raw.length||raw.length>100||raw.some(id=>typeof id!=="number"||!Number.isSafeInteger(id)||id<=0)||input.status!=="cancelled")return json({success:false,message:"Hanya pembatalan reservasi dengan ID valid (1–100 item) yang didukung."},400);
 const ids=[...new Set(raw as number[])];if(ids.length!==raw.length)return json({success:false,message:"ID reservasi duplikat tidak diperbolehkan."},400);
 const db=await getRequestD1(),marks=ids.map(()=>"?").join(",");
 const existing=await d1All<Existing>(db,`SELECT b.id,b.status,EXISTS(SELECT 1 FROM payment_transactions p WHERE p.booking_id=b.id AND p.status IN ('paid','partially_refunded')) AS financial_hold FROM bookings b WHERE b.id IN (${marks})`,ids);
 if(existing.length!==ids.length)return json({success:false,message:"Satu atau lebih reservasi tidak ditemukan. Tidak ada perubahan dilakukan."},404);
 const financialHold=existing.filter(x=>Number(x.financial_hold)===1);
 if(financialHold.length)return json({success:false,message:`Reservasi ${financialHold.map(x=>`#${x.id}`).join(", ")} memiliki pembayaran lunas atau pengembalian sebagian. Selesaikan pengembalian dana sebelum membatalkan reservasi.`,code:"REFUND_RESOLUTION_REQUIRED"},409);
 const ineligible=existing.filter(x=>x.status!=="confirmed");
 if(ineligible.length)return json({success:false,message:`Reservasi ${ineligible.map(x=>`#${x.id}`).join(", ")} tidak lagi berstatus confirmed. Tidak ada perubahan dilakukan.`},409);
 const metadata=JSON.stringify({reason:reason||null,bulk:ids.length>1,reservation_ids:ids});
 const statements=[
  d1Statement(db,`UPDATE bookings SET status='cancelled' WHERE id IN (${marks}) AND status='confirmed'`,ids),
  ...ids.map(id=>d1Statement(db,"INSERT INTO audit_logs(actor_user_id,action_code,entity_type,entity_id,summary,metadata) VALUES(?,'reservation.cancelled','reservation',?,?,?)",[admin.id,String(id),`Reservasi #${id} dibatalkan.`,metadata]))
 ];
 const results=await d1Batch(db,statements),updated=Number(results[0]?.meta?.changes??0);
 if(updated!==ids.length)return json({success:false,message:"Status reservasi berubah selama pemrosesan. Periksa ulang daftar reservasi."},409);
 return json({success:true,updated,message:ids.length===1?`Reservasi #${ids[0]} dibatalkan.`:`${ids.length} reservasi berhasil dibatalkan.`});
}catch(error){const message=error instanceof Error?error.message:String(error);if(message.includes("booking cancellation requires refund resolution"))return json({success:false,message:"Pembatalan ditolak karena pembayaran lunas atau pengembalian sebagian belum diselesaikan.",code:"REFUND_RESOLUTION_REQUIRED"},409);console.error("PATCH /api/admin/reservations failed:",error);return json({success:false,message:"Status reservasi belum berhasil diubah."},500);}}
