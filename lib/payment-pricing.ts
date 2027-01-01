/** Pure prototype pricing helpers shared by payment views. No database/runtime dependencies. */
export function getNightCount(checkIn:string,checkOut:string):number{
 const start=Date.parse(`${checkIn}T00:00:00.000Z`),end=Date.parse(`${checkOut}T00:00:00.000Z`);
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return 0;
 return Math.round((end-start)/86_400_000);
}
/** Must stay aligned with the illustrative prices shown by the booking UI. */
export function getNightlyRate(roomType:string):number|null{
 const rates:Record<string,number>={Standard:650_000,Deluxe:850_000,Suite:1_450_000,Family:1_250_000,Executive:1_650_000};
 return rates[roomType]??null;
}
