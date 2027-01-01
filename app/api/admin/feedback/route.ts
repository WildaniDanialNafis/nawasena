import {NextResponse} from "next/server";
import {d1All,d1Batch,d1First,d1Statement} from "@/lib/d1";
import {getRequestD1} from "@/lib/d1-context";
import {adminHasPermission,getCurrentAdmin} from "@/lib/admin-auth";
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
function isSameOriginAdminMutation(request:Request):boolean{
 const header=request.headers.get("origin");if(!header)return false;
 let origin:string;try{origin=new URL(header).origin;}catch{return false;}
 const allowed=new Set<string>();try{allowed.add(new URL(request.url).origin);}catch{return false;}
 const configured=process.env.NGROK_PUBLIC_URL?.trim();
 if(configured){try{const u=new URL(configured);if(u.protocol!=="https:"||u.username||u.password||u.pathname!=="/"||u.search||u.hash)return false;allowed.add(u.origin);}catch{return false;}}
 if(process.env.NODE_ENV!=="production"){const port=process.env.PORT||"3000";allowed.add(`http://localhost:${port}`);allowed.add(`http://127.0.0.1:${port}`);allowed.add(`http://[::1]:${port}`);}
 return allowed.has(origin);
}
type FeedbackRow={id:number;booking_id:number;rating:number;category:string;message:string;status:string;admin_response:string|null;created_at:string;updated_at:string;responded_at:string|null;guest_name:string;guest_email:string;room_name:string;room_type:string;check_in:string;check_out:string};
type Found={id:number;booking_id:number};
export async function GET(request:Request){void request.url;try{
 const admin=await getCurrentAdmin();if(!admin)return json({success:false,message:"Silakan masuk sebagai admin."},401);
 if(!adminHasPermission(admin,"reservations.view"))return json({success:false,message:"Permission tidak mencukupi."},403);
 const db=await getRequestD1();
 const rows=await d1All<FeedbackRow>(db,`SELECT f.id,f.booking_id,f.rating,f.category,f.message,f.status,f.admin_response,
 f.created_at,f.updated_at,f.responded_at,u.name AS guest_name,u.email AS guest_email,r.name AS room_name,r.type AS room_type,
 b.check_in,b.check_out FROM guest_feedback f INNER JOIN bookings b ON b.id=f.booking_id
 INNER JOIN users u ON u.id=f.user_id INNER JOIN rooms r ON r.id=b.room_id
 ORDER BY CASE f.status WHEN 'new' THEN 0 WHEN 'in_review' THEN 1 WHEN 'responded' THEN 2 ELSE 3 END,f.created_at DESC,f.id DESC LIMIT 500`);
 const counts={total:rows.length,new:rows.filter(x=>x.status==="new").length,in_review:rows.filter(x=>x.status==="in_review").length,responded:rows.filter(x=>x.status==="responded").length};
 return json({success:true,feedbacks:rows,counts});
}catch(error){console.error("GET /api/admin/feedback failed:",error);return json({success:false,message:"Daftar feedback belum dapat dimuat."},500);}}
export async function PATCH(request:Request){try{
 if(!isSameOriginAdminMutation(request))return json({success:false,message:"Permintaan lintas origin ditolak."},403);
 const admin=await getCurrentAdmin();if(!admin)return json({success:false,message:"Silakan masuk sebagai admin."},401);
 if(!adminHasPermission(admin,"reservations.view"))return json({success:false,message:"Permission tidak mencukupi."},403);
 let body:unknown;try{body=await request.json();}catch{return json({success:false,message:"Isi balasan tidak valid."},400);}
 if(!body||typeof body!=="object"||Array.isArray(body))return json({success:false,message:"Isi balasan tidak valid."},400);
 const input=body as Record<string,unknown>,id=input.id,response=typeof input.response==="string"?input.response.trim():"";
 if(typeof id!=="number"||!Number.isSafeInteger(id)||id<1)return json({success:false,message:"ID feedback tidak valid."},400);
 if(response.length<5||response.length>2000)return json({success:false,message:"Balasan admin harus berisi 5–2.000 karakter."},400);
 const db=await getRequestD1(),found=await d1First<Found>(db,"SELECT id,booking_id FROM guest_feedback WHERE id=? LIMIT 1",[id]);
 if(!found)return json({success:false,message:"Feedback tidak ditemukan."},404);
 const result=await d1Batch(db,[
  d1Statement(db,"UPDATE guest_feedback SET admin_response=?,status='responded',responded_by_admin_id=?,responded_at=strftime('%Y-%m-%d %H:%M:%S','now'),updated_at=strftime('%Y-%m-%d %H:%M:%S','now') WHERE id=?",[response,admin.id,id]),
  d1Statement(db,"INSERT INTO audit_logs(actor_user_id,action_code,entity_type,entity_id,summary,metadata) VALUES(?,'guest_feedback.responded','guest_feedback',?,?,?)",[admin.id,String(id),`Admin membalas feedback untuk reservasi #${Number(found.booking_id)}.`,JSON.stringify({feedback_id:id,booking_id:Number(found.booking_id)})])
 ]);
 if(Number(result[0]?.meta?.changes??0)!==1)return json({success:false,message:"Balasan belum berhasil disimpan."},409);
 return json({success:true,message:"Balasan tersimpan dan dapat dilihat tamu di halaman reservasi."});
}catch(error){console.error("PATCH /api/admin/feedback failed:",error);return json({success:false,message:"Balasan belum berhasil disimpan."},500);}}
