import {NextResponse} from "next/server";
import {getRequestD1} from "@/lib/d1-context";
import {d1All,d1First} from "@/lib/d1";
import {adminHasPermission,getCurrentAdmin} from "@/lib/admin-auth";
type P={booking_a_id:number;booking_b_id:number};
type C={confirmed_count:number;total_count:number;invalid_count:number};
type R={id:number;name:string;type:string;capacity:number;status:string};
type B={id:number;user_id:number;guest_name:string;room_id:number;room_name:string;room_type:string;capacity:number;check_in:string;check_out:string;status:string;created_at:string};
export async function GET(request:Request){void request.url;try{
const admin=await getCurrentAdmin();
if(!admin)return NextResponse.json({success:false,message:"Silakan masuk untuk melihat panel penelitian."},{status:401,headers:{"Cache-Control":"no-store"}});
if(!adminHasPermission(admin,"research.view"))return NextResponse.json({success:false,message:"Akun ini tidak memiliki permission research.view."},{status:403,headers:{"Cache-Control":"no-store"}});
const db=await getRequestD1();
const [pairs,counts,rooms,reservations]=await Promise.all([
d1All<P>(db,"SELECT a.id AS booking_a_id,b.id AS booking_b_id FROM bookings a JOIN bookings b ON a.room_id=b.room_id AND a.id<b.id WHERE a.status='confirmed' AND b.status='confirmed' AND a.check_in<b.check_out AND b.check_in<a.check_out ORDER BY a.id,b.id"),
d1First<C>(db,"SELECT (SELECT COUNT(*) FROM bookings WHERE status='confirmed') AS confirmed_count,(SELECT COUNT(*) FROM bookings) AS total_count,(SELECT COALESCE(SUM(CASE WHEN b.check_out<=b.check_in OR u.id IS NULL OR r.id IS NULL THEN 1 ELSE 0 END),0) FROM bookings b LEFT JOIN users u ON u.id=b.user_id LEFT JOIN rooms r ON r.id=b.room_id) AS invalid_count"),
d1All<R>(db,"SELECT id,name,type,capacity,status FROM rooms ORDER BY id ASC"),
d1All<B>(db,"SELECT b.id,b.user_id,u.name AS guest_name,b.room_id,r.name AS room_name,r.type AS room_type,r.capacity,b.check_in,b.check_out,b.status,b.created_at FROM bookings b INNER JOIN users u ON u.id=b.user_id INNER JOIN rooms r ON r.id=b.room_id ORDER BY b.created_at DESC,b.id DESC LIMIT 200")]);
const ids=new Set<number>();for(const p of pairs){ids.add(Number(p.booking_a_id));ids.add(Number(p.booking_b_id));}
const confirmed=Number(counts?.confirmed_count??0),total=Number(counts?.total_count??0),invalid=Number(counts?.invalid_count??0),pct=(v:number)=>Math.round(v*100)/100;
const verification={success:true,conflict_pairs:pairs.length,problem_booking_count:ids.size,confirmed_booking_count:confirmed,double_booking_denominator:confirmed,double_booking_rate_percent:confirmed?pct(ids.size/confirmed*100):0,consistency_percent:total?pct((total-invalid)/total*100):100,total_booking_count:total,invalid_booking_count:invalid,sample_pairs:pairs.slice(0,100).map(p=>({booking_a_id:Number(p.booking_a_id),booking_b_id:Number(p.booking_b_id)})),sample_pairs_truncated:pairs.length>100};
return NextResponse.json({success:true,verification,rooms,reservations},{headers:{"Cache-Control":"no-store"}});
}catch(error){console.error("GET /api/admin/research failed:",error);return NextResponse.json({success:false,message:"Data penelitian belum dapat dimuat."},{status:500,headers:{"Cache-Control":"no-store"}});}}
