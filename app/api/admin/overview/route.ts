import {NextResponse} from "next/server";
import {getRequestD1} from "@/lib/d1-context";
import {d1All,d1First} from "@/lib/d1";
import {adminHasPermission,getCurrentAdmin} from "@/lib/admin-auth";
type C=Record<string,number|string|null>;
type B={id:number;guest_name:string;room_name:string;room_type:string;check_in:string;check_out:string;status:string;created_at:string};
const n=(v:unknown)=>Number(v??0);
export async function GET(request:Request){void request.url;try{
const admin=await getCurrentAdmin();
if(!admin)return NextResponse.json({success:false,message:"Silakan masuk sebagai admin."},{status:401,headers:{"Cache-Control":"no-store"}});
if(!adminHasPermission(admin,"dashboard.view"))return NextResponse.json({success:false,message:"Permission tidak mencukupi."},{status:403,headers:{"Cache-Control":"no-store"}});
const db=await getRequestD1();
const [r,b,u,recent]=await Promise.all([
d1First<C>(db,"SELECT COUNT(*) AS total,COALESCE(SUM(CASE WHEN status='available' THEN 1 ELSE 0 END),0) AS available FROM rooms"),
d1First<C>(db,"SELECT COUNT(*) AS total,COALESCE(SUM(CASE WHEN status='confirmed' THEN 1 ELSE 0 END),0) AS confirmed,COALESCE(SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END),0) AS cancelled,COALESCE(SUM(CASE WHEN status='confirmed' AND check_in=date('now') THEN 1 ELSE 0 END),0) AS check_in_today,COALESCE(SUM(CASE WHEN status='confirmed' AND check_out=date('now') THEN 1 ELSE 0 END),0) AS check_out_today FROM bookings"),
d1First<C>(db,"SELECT COUNT(*) AS total FROM users WHERE lower(email) NOT LIKE '%@nawasena.com'"),
d1All<B>(db,"SELECT b.id,u.name AS guest_name,r.name AS room_name,r.type AS room_type,b.check_in,b.check_out,b.status,b.created_at FROM bookings b INNER JOIN users u ON u.id=b.user_id INNER JOIN rooms r ON r.id=b.room_id ORDER BY b.created_at DESC,b.id DESC LIMIT 8")]);
return NextResponse.json({success:true,admin:{name:admin.name,email:admin.email,roles:admin.roles,permissions:admin.permissions},rooms:{total:n(r?.total),available:n(r?.available)},bookings:{total:n(b?.total),confirmed:n(b?.confirmed),cancelled:n(b?.cancelled),check_in_today:n(b?.check_in_today),check_out_today:n(b?.check_out_today)},users:{total:n(u?.total)},recent},{headers:{"Cache-Control":"no-store"}});
}catch(error){console.error("GET /api/admin/overview failed:",error);return NextResponse.json({success:false,message:"Ringkasan admin belum dapat dimuat."},{status:500,headers:{"Cache-Control":"no-store"}});}}
