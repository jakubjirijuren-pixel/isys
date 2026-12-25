const NERVA_CRM='https://nerva.juren-solutions.eu/api/crm/intake/';
export async function nervaFeedback(db,source,body){
 const {data,error}=await db.auth.getSession();
 if(error||!data?.session?.access_token)throw Error('Přihlášení vypršelo.');
 const res=await fetch(NERVA_CRM+source,{method:body?'POST':'GET',credentials:'omit',
  headers:{Authorization:'Bearer '+data.session.access_token,...(body?{'Content-Type':'application/json'}:{})},
  body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(30000)});
 let out;try{out=await res.json()}catch{throw Error('NERVA CRM zatím není dostupné. Zpráva nebyla potvrzena.')}
 if(!res.ok)throw Error(out.error||'NERVA CRM požadavek nepřijalo.');
 return out;
}
export function photoData(file){if(!file)return Promise.resolve({});return new Promise((resolve,reject)=>{let r=new FileReader();r.onerror=()=>reject(Error('Fotografii nelze načíst.'));r.onload=()=>resolve({photo:String(r.result).split(',',2)[1],photo_type:file.type});r.readAsDataURL(file)})}
