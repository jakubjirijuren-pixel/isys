import KeyBorrowerPicker from "./KeyBorrowerPicker.jsx";
import {printKeyReceipt} from "./KeyReceiptPrint.js";
import BulkKeyLoan from "./BulkKeyLoan.jsx";
import "./bulk-keys.css";
import FieldWizardForm from "./FieldWizardForm.jsx";
import * as XLSX from "xlsx";
import React,{useEffect,useRef,useState} from "react";
import "./keys.css";
import "./foxa-keys-field.css";
import KeyKiosk from "./KeyKiosk.jsx";
import KeyBarcode from "./KeyBarcode.jsx";
import KeyNfcWriter from "./KeyNfcWriter.jsx";
import html2pdf from "html2pdf.js";
import {SBD_LOGO} from "./SbdProtocolLogo.js";
import {stampImage} from "./SbdProtocolStamp.js";
const localTime=()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)};
const empty=()=>({building_id:"",borrower:"",contact_email:"",phone:"",company:"",email:"",key_description:"",borrowed_at:"",return_due_at:"",return_office:"",note:""});
const esc=v=>String(v??"").replace(/[&<>"\x27]/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","\x27":"&#39;"}[ch]));
const fmt=v=>v?new Date(v).toLocaleString("cs-CZ",{dateStyle:"short",timeStyle:"short"}):"—";
const buildingDisplay=(b,prefix="Objekt")=>{const number=String(b?.object_number??"").trim();const raw=String(b?.street||b?.name||b?.address||"").trim();let detail=raw;if(number){const normalized=raw.replace(/^objekt\s+/i,"").trim();if(normalized===number)detail="";else if(normalized.startsWith(number)&&[" ","-","–","—",":"].includes(normalized.charAt(number.length))){detail=normalized.slice(number.length).replace(/^[\s–—:-]+/,"").trim();}}return [number?prefix+" "+number:null,detail,b?.city].filter(Boolean).join(" – ")};
function KeyBuildingPicker({buildings,value,onChange}){
 const [open,setOpen]=useState(false),[query,setQuery]=useState("");
 const root=useRef(null),searchRef=useRef(null);
 const label=b=>buildingDisplay(b);
 const selected=buildings.find(b=>String(b.id)===String(value));
 const options=[...buildings].filter(b=>label(b).toLocaleLowerCase("cs").includes(query.trim().toLocaleLowerCase("cs"))).sort((a,b)=>String(a.object_number||"").localeCompare(String(b.object_number||""),"cs",{numeric:true}));
 useEffect(()=>{if(!open)return;const outside=e=>{if(!root.current?.contains(e.target))setOpen(false)};const escape=e=>{if(e.key==="Escape")setOpen(false)};document.addEventListener("pointerdown",outside);document.addEventListener("keydown",escape);return()=>{document.removeEventListener("pointerdown",outside);document.removeEventListener("keydown",escape)}},[open]);
 useEffect(()=>{if(open)searchRef.current?.focus();else setQuery("")},[open]);
 return <div ref={root} className={"filterdropdown inspectionbuildingpicker"+(open?" isopen":"")}><button type="button" className="filtertrigger" aria-expanded={open} aria-haspopup="listbox" onClick={()=>setOpen(v=>!v)}><span>{selected?label(selected):"Vyber objekt…"}</span><span className="filterchevron" aria-hidden="true">⌄</span></button>{open&&<div className="filtermenu inspectionbuildingmenu"><input ref={searchRef} type="search" aria-label="Vyhledat objekt" placeholder="Hledat číslo, ulici nebo město…" value={query} onChange={e=>setQuery(e.target.value)}/><div role="listbox" aria-label="Seznam objektů" className="inspectionbuildingoptions">{options.length?options.map(b=><button type="button" role="option" aria-selected={String(b.id)===String(value)} className={String(b.id)===String(value)?"chosen":""} key={b.id} onClick={()=>{onChange(String(b.id));setOpen(false)}}>{label(b)}</button>):<p>Žádné odpovídající objekty.</p>}</div></div>}</div>;
}
export default function Keys({supabase,buildings,userId,isAdmin=false,initialFilter="active",currentAccountName="",reportSignature,accountDirectory=[],terminalMode=false,delegation=null,keyReceiptEnabled=false}){
 const representedName=delegation?accountDirectory.find(a=>String(a.id)===String(delegation.represented_user_id))?.display_name?.trim()||"":"";
 const [officeOptions,setOfficeOptions]=useState(["312","313","314","315","316","317"]);
 useEffect(()=>{let alive=true;supabase.rpc("foxa_list_return_offices").then(({data,error})=>{if(alive&&!error)setOfficeOptions([...new Set(["312","313","314","315","316","317",...(data||[]).map(x=>x.office_number)])].sort((a,b)=>a.localeCompare(b,"cs",{numeric:true})))});return()=>{alive=false}},[supabase]);
 const [defaultOffice,setDefaultOffice]=useState("");
 const [officeOverridden,setOfficeOverridden]=useState(false);
 const effectiveOfficeUser=delegation?.represented_user_id||userId;
 useEffect(()=>{let active=true;setDefaultOffice("");setOfficeOverridden(false);setForm(v=>({...v,return_office:""}));if(effectiveOfficeUser)supabase.rpc("foxa_get_return_office",{p_user:effectiveOfficeUser}).then(({data,error})=>{if(active&&!error){setDefaultOffice(data||"");setForm(v=>({...v,return_office:data||""}))}});return()=>{active=false}},[effectiveOfficeUser,supabase]);
 const [rows,setRows]=useState([]),[keys,setKeys]=useState([]),[form,setForm]=useState(empty),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[filter,setFilter]=useState(initialFilter),[viewMode,setViewMode]=useState(()=>{try{return localStorage.getItem("isys-keys-view")==="list"?"list":"cards"}catch{return "cards"}}),[search,setSearch]=useState(""),[buildingFilter,setBuildingFilter]=useState(""),[dateFrom,setDateFrom]=useState(""),[dateTo,setDateTo]=useState(""),[returning,setReturning]=useState(null),[returnDate,setReturnDate]=useState(localTime);
 const [protocolScans,setProtocolScans]=useState({});
 const [protocolScanBusy,setProtocolScanBusy]=useState("");
 const protocolScanInputRef=useRef(null);
 const [protocolScanTarget,setProtocolScanTarget]=useState(null);
 const uploadProtocolScan=async(event)=>{
  const file=event.target.files?.[0],loan=protocolScanTarget;
  event.target.value="";
  if(!file||!loan||!(isAdmin||String(loan.issued_by)===String(userId)))return;
  if(file.type!=="application/pdf"&&!file.name.toLowerCase().endsWith(".pdf")){setError("Lze nahrát pouze PDF.");return}
  if(file.size>10*1024*1024){setError("PDF může mít maximálně 10 MB.");return}
  setProtocolScanBusy(loan.id);setError("");
  const path=loan.id+"/"+crypto.randomUUID()+".pdf";
  try{
   const {error:uploadError}=await supabase.storage.from("foxa-key-protocol-scans").upload(path,file,{contentType:"application/pdf",upsert:false});
   if(uploadError)throw uploadError;
   const {data:orgId,error:orgError}=await supabase.rpc("foxa_get_active_organization");
   if(orgError||!orgId)throw orgError||new Error("Aktivní organizace nebyla nalezena.");
   const {error:saveError}=await supabase.from("foxa_key_loan_scans").upsert({loan_id:loan.id,organization_id:orgId,storage_path:path,uploaded_by:userId,uploaded_at:new Date().toISOString()},{onConflict:"loan_id"});
   if(saveError)throw saveError;
   setProtocolScans(old=>({...old,[loan.id]:{storage_path:path,uploaded_at:new Date().toISOString()}}));
   setNotice("Naskenovaný předávací protokol byl uložen.");
  }catch(e){setError("Nahrání protokolu selhalo: "+(e?.message||"Neznámá chyba"))}
  finally{setProtocolScanBusy("");setProtocolScanTarget(null)}
 };
 const openProtocolScan=async loan=>{
  const scan=protocolScans[loan.id];if(!scan)return;
  setProtocolScanBusy(loan.id);setError("");
  try{
   const {data,error}=await supabase.storage.from("foxa-key-protocol-scans").createSignedUrl(scan.storage_path,60);
   if(error||!data?.signedUrl)throw error||new Error("Odkaz nelze vytvořit.");
   window.open(data.signedUrl,"_blank","noopener,noreferrer");
  }catch(e){setError("Otevření skenu selhalo: "+(e?.message||"Neznámá chyba"))}
  finally{setProtocolScanBusy("")}
 };
 const [editingLoan,setEditingLoan]=useState(null),[editFields,setEditFields]=useState(null),[deletingLoan,setDeletingLoan]=useState(null);
 const [returnMode,setReturnMode]=useState("full"),[partialReturned,setPartialReturned]=useState(""),[partialRemaining,setPartialRemaining]=useState(""),[partialHistory,setPartialHistory]=useState([]);
 const [loanSort,setLoanSort]=useState(()=>{try{return localStorage.getItem("isys-keys-sort")==="center_asc"?"center_asc":localStorage.getItem("isys-keys-sort")==="center_desc"?"center_desc":"newest"}catch{return "newest"}});
 const [fieldMode,setFieldMode]=useState("home");
 const [receiptLoans,setReceiptLoans]=useState([]);
 const [bulkLoanOpen,setBulkLoanOpen]=useState(false);
 const [fieldStep,setFieldStep]=useState(0);
 const [loanVariant,setLoanVariant]=useState("standard"),[pdfBusy,setPdfBusy]=useState(false),[backupBusy,setBackupBusy]=useState(false);
 const [borrowerPanel,setBorrowerPanel]=useState(false),[borrowerRows,setBorrowerRows]=useState([]),[borrowerName,setBorrowerName]=useState(""),[borrowerBusy,setBorrowerBusy]=useState(false);
 const refreshBorrowers=async()=>{const {data,error:e}=await supabase.from("key_borrowers").select("id,full_name,active").order("full_name");if(e)setError("Seznam vypůjčitelů: "+e.message);else setBorrowerRows(data||[])};
 useEffect(()=>{if(isAdmin)refreshBorrowers()},[isAdmin]);
 const addBorrower=async e=>{e.preventDefault();const name=borrowerName.trim();if(name.length<2)return;setBorrowerBusy(true);const {error:e2}=await supabase.from("key_borrowers").insert({full_name:name});if(e2)setError("Nelze přidat vypůjčitele: "+e2.message);else{setBorrowerName("");await refreshBorrowers()}setBorrowerBusy(false)};
 const editBorrower=async person=>{const name=window.prompt("Jméno a příjmení",person.full_name)?.trim();if(!name||name===person.full_name)return;const {error:e}=await supabase.from("key_borrowers").update({full_name:name}).eq("id",person.id);if(e)setError(e.message);else await refreshBorrowers()};
 const toggleBorrower=async person=>{const {error:e}=await supabase.from("key_borrowers").update({active:!person.active}).eq("id",person.id);if(e)setError(e.message);else await refreshBorrowers()};
 const [kioskOpen,setKioskOpen]=useState(false),[catalogOpen,setCatalogOpen]=useState(false),[newKey,setNewKey]=useState({building_id:"",label:"",identifier:""}),[catalogBusy,setCatalogBusy]=useState(false);
 const createBundle=async e=>{e.preventDefault();if(!newKey.building_id||!newKey.label.trim())return;setCatalogBusy(true);setError("");
 const {error:e2}=await supabase.from("keys").insert({building_id:newKey.building_id,label:newKey.label.trim(),identifier:newKey.identifier.trim()||null});
 if(e2)setError("Svazek se nepodařilo uložit: "+e2.message);else{setNewKey({building_id:"",label:"",identifier:""});setNotice("Svazek byl založen. Čárový kód se vytvoří automaticky.");await load()}setCatalogBusy(false)};
 const printBarcodes=()=>{window.print()};
 const sorted=[...buildings].sort((a,b)=>String(a.object_number||a.name||"").localeCompare(String(b.object_number||b.name||""),"cs",{numeric:true}));
 const names=Object.fromEntries(buildings.map(b=>[b.id,buildingDisplay({...b,street:"",city:""})]));
 const downloadExcelBackup=async()=>{
  if(backupBusy)return;
  setBackupBusy(true);setError("");setNotice("");
  try{
   // Always query the database, not the filtered/on-screen rows. Supabase caps individual requests.
   const readAll=async(table,order)=>{
    const result=[];const pageSize=500;
    for(let offset=0;;offset+=pageSize){
     const {data,error:e}=await supabase.from(table).select("*").order(order,{ascending:false}).range(offset,offset+pageSize-1);
     if(e)throw new Error(table+": "+e.message);
     result.push(...(data||[]));
     if(!data||data.length<pageSize)break;
    }
    return result;
   };
   const [loans,history,catalog]=await Promise.all([
    readAll("key_loans","loaned_at"),
    readAll("key_loan_partial_returns","returned_at"),
    readAll("keys","id")
   ]);
   const buildingById=Object.fromEntries(buildings.map(b=>[String(b.id),b]));
   const bundleById=Object.fromEntries(catalog.map(k=>[String(k.id),k]));
   const person=id=>accountDirectory.find(u=>String(u.id)===String(id));
   const safe=v=>typeof v==="string"&&/^[=+@\-\t\r]/.test(v)?"'"+v:v??"";
   const date=v=>v?new Date(v):null;
   const rows=loans.map(l=>{
    const b=buildingById[String(l.building_id)]||{};
    const bundle=bundleById[String(l.key_id)]||{};
    return {"ID výpůjčky":safe(l.id),"Číslo objektu":safe(b.object_number),"Objekt":safe(b.name||b.address||""),"Adresa":safe([b.street,b.city].filter(Boolean).join(", ")||b.address),"Vypůjčitel":safe(l.borrower_name),"Telefon":safe(l.borrower_phone),"Společnost":safe(l.borrower_company),"E-mail":safe(l.borrower_email),"Klíče / svazek":safe(l.key_description||bundle.label||""),"Identifikátor svazku":safe(bundle.identifier),"Datum výpůjčky":date(l.loaned_at),"Datum vrácení":date(l.returned_at),"Stav":l.returned_at?"Vráceno":"Vypůjčeno","Typ protokolu":safe(l.protocol_type),"Vydal":safe(person(l.issued_by)?.display_name||person(l.issued_by)?.email||l.issued_by),"Poznámka":safe(l.notes)};
   });
   const partial=history.map(h=>({"ID záznamu":safe(h.id),"ID výpůjčky":safe(h.loan_id),"Datum částečného vrácení":date(h.returned_at),"Vrácené klíče":safe(h.returned_description),"Zbývající klíče":safe(h.remaining_description),"Zaznamenal":safe(person(h.recorded_by)?.display_name||person(h.recorded_by)?.email||h.recorded_by)}));
   const bundles=catalog.map(k=>({"ID svazku":safe(k.id),"Číslo objektu":safe(buildingById[String(k.building_id)]?.object_number),"Objekt":safe(buildingById[String(k.building_id)]?.name||buildingById[String(k.building_id)]?.address),"Označení":safe(k.label),"Identifikátor":safe(k.identifier),"Aktivní":k.active===true?"Ano":k.active===false?"Ne":""}));
   const wb=XLSX.utils.book_new();
   for(const [name,data] of [["Výpůjčky",rows],["Částečná vrácení",partial],["Svazky klíčů",bundles]]){
    const ws=XLSX.utils.json_to_sheet(data.length?data:[{"Informace":"Žádné záznamy"}],{cellDates:true,dateNF:"dd.mm.yyyy hh:mm"});
    ws["!cols"]=Object.keys(data[0]||{"Informace":""}).map(key=>({wch:Math.min(48,Math.max(16,key.length+4))}));
    XLSX.utils.book_append_sheet(wb,ws,name);
   }
   XLSX.writeFile(wb,"FOXA_zaloha_centralni_registr_klicu_"+new Date().toISOString().slice(0,10)+".xlsx");
   setNotice("Excelová záloha byla vytvořena: "+loans.length+" výpůjček, "+history.length+" částečných vrácení a "+catalog.length+" svazků.");
  }catch(e){setError("Zálohu se nepodařilo vytvořit: "+(e?.message||"neznámá chyba"))}
  finally{setBackupBusy(false)}
 };
 const load=async()=>{setLoading(true);const [loans,catalog,history,scans]=await Promise.all([supabase.from("key_loans").select("*").order("loaned_at",{ascending:false}),supabase.from("keys").select("*").order("label"),supabase.from("key_loan_partial_returns").select("id,loan_id,returned_description,remaining_description,returned_at,recorded_by").order("returned_at",{ascending:false}),supabase.from("foxa_key_loan_scans").select("loan_id,storage_path,uploaded_at")]);if(loans.error||catalog.error)setError("Načtení evidence selhalo: "+(loans.error||catalog.error).message+" (zkontroluj přístupová pravidla tabulek keys a key_loans).");else{setRows(loans.data||[]);setKeys(catalog.data||[]);setPartialHistory(history.error?[]:history.data||[]);setProtocolScans(Object.fromEntries((scans.data||[]).map(x=>[x.loan_id,x])));setError(history.error?"Historii částečných vrácení se nepodařilo načíst: "+history.error.message:"")}setLoading(false)};
 useEffect(()=>{load()},[]);
 useEffect(()=>{setFilter(initialFilter)},[initialFilter]);
 useEffect(()=>{try{localStorage.setItem("isys-keys-view",viewMode)}catch{}},[viewMode]);
 useEffect(()=>{try{localStorage.setItem("isys-keys-sort",loanSort)}catch{}},[loanSort]);
 const keyName=k=>[k?.label,k?.identifier&&"("+k.identifier+")"].filter(Boolean).join(" ")||"Neznámý klíč";
 const byId=Object.fromEntries(keys.map(k=>[k.id,k]));
 const create=async event=>{
  event.preventDefault();if(busy)return;
  if(!form.building_id){setError("Vyber objekt.");return}
  if(loanVariant==="handover"&&(!/^\S+\s+\S+/.test(form.borrower.trim())||!/^\+?[0-9][0-9 ()-]{7,19}$/.test(form.phone.trim()))){setError("Pro předávací protokol vyplňte jméno, příjmení a platné telefonní číslo.");return}
  if(delegation&&loanVariant==="handover"&&!representedName){setError("Jméno zastupovaného zaměstnance není dostupné. Obnov seznam zaměstnanců a zkus to znovu.");return}
  setBusy(true);setError("");setNotice("");
  const payload={building_id:form.building_id,key_description:form.key_description.trim(),borrower_name:form.borrower.trim(),loaned_at:form.borrowed_at?new Date(form.borrowed_at).toISOString():new Date().toISOString(),handover_date_explicit:!!form.borrowed_at,return_due_at:form.return_due_at?new Date(form.return_due_at+"T12:00:00").toISOString():null,notes:form.note.trim()||null,issued_by:userId,protocol_type:loanVariant,borrower_phone:loanVariant==="handover"?form.phone.trim():null,borrower_company:loanVariant==="handover"?form.company.trim()||null:null,borrower_email:(form.contact_email||form.email).trim()||null,handover_signer_name:loanVariant==="handover"?(delegation?representedName:(currentAccountName||reportSignature?.name||"").trim())||null:null,return_office:form.return_office.trim()||null};
  const {data:created,error:e}=delegation?await supabase.rpc("foxa_delegated_key_loan_create",{p_payload:payload}):await supabase.from("key_loans").insert(payload).select("*").single();
  if(e)setError("Výpůjčku se nepodařilo uložit: "+e.message);
  else{
   setForm({...empty(),return_office:defaultOffice});setOfficeOverridden(false);setNotice(loanVariant==="handover"?"Výpůjčka byla uložena. Nyní lze vytisknout předávací protokol.":"Výpůjčka klíčů byla zapsána.");
   await load();
   if(created)setReceiptLoans([created]);
   if(created&&created.borrower_email){const {error:mailError}=await supabase.functions.invoke("foxa-key-loan-email",{body:{loan_id:created.id,kind:"loan_receipt"}});if(mailError)setNotice("Výpůjčka byla uložena, ale stvrzenku se nepodařilo odeslat.");}
   if(loanVariant==="handover"&&created)await exportProtocol(created);
  }
  setBusy(false)
 };
 const emailBorrower=async loan=>{
  if(busy)return;
  setError("");setBusy(true);
  try{
   const {data,error}=await supabase.functions.invoke("foxa-key-loan-email",{body:{loan_id:String(loan.id)}});
   if(error){
    let detail="";
    try{const response=error.context;if(response&&typeof response.json==="function"){const payload=await response.json();detail=payload?.error||""}}catch{}
    throw new Error(detail||error.message||"Odeslání e-mailu selhalo.");
   }
   if(!data?.ok)throw new Error(data?.error||"SMTP server nepotvrdil odeslání.");
   setNotice("Upozornění na výpůjčku bylo odesláno přes SMTP.");
  }catch(e){setError("E-mail se nepodařilo odeslat: "+String(e?.message||e))}
  finally{setBusy(false)}
 };
 const resendReturnReceipt=async loan=>{
  if(!isAdmin||busy||!loan?.returned_at||!loan?.borrower_email)return;
  if(!window.confirm("Znovu odeslat potvrzení o vrácení na "+loan.borrower_email+"?"))return;
  setError("");setBusy(true);
  try{
   const {data,error}=await supabase.functions.invoke("foxa-key-loan-email",{body:{loan_id:String(loan.id),kind:"return_receipt"}});
   if(error){
    let detail="";
    try{const response=error.context;if(response&&typeof response.json==="function"){const payload=await response.json();detail=payload?.error||""}}catch{}
    throw new Error(detail||error.message||"Odeslání selhalo.");
   }
   if(!data?.ok)throw new Error(data?.error||"SMTP server nepotvrdil odeslání.");
   setNotice("Potvrzení o vrácení bylo znovu odesláno na "+loan.borrower_email+".");
  }catch(e){setError("Potvrzení o vrácení se nepodařilo odeslat: "+String(e?.message||e))}
  finally{setBusy(false)}
 };
 const exportProtocol=async loan=>{
  if(pdfBusy)return;
  setPdfBusy(true);
  const building=buildings.find(b=>String(b.id)===String(loan.building_id));
  const objectLabel=buildingDisplay(building,"Středisko")||"Neuvedený objekt";
  const filename="FOXA_predavaci_protokol_klice_"+String(building?.object_number||"objekt").replace(/[^a-zA-Z0-9_-]/g,"_")+"_"+String(loan.id).slice(0,8)+".pdf";
  const logoSrc="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(SBD_LOGO);
  const handoverDate=new Date(loan.loaned_at).toLocaleDateString("cs-CZ");
  const signerName=loan.handover_signer_name||accountDirectory.find(a=>String(a.id)===String(loan.issued_by))?.display_name||currentAccountName||reportSignature?.name||"";
  const signatureSrc=(!loan.handover_signer_name||loan.handover_signer_name===currentAccountName)&&/^data:image\/(png|jpeg|webp);base64,/.test(reportSignature?.image||"")?reportSignature.image:"";
  const body=`<article class="document"><div class="letterhead"><img src="${logoSrc}" alt="SBD Praha 8"/><div><strong>Stavební bytové družstvo Praha 8</strong><p>Horňátecká 1772/19, 182 00 Praha 8</p><p>IČO: 00034550 · DIČ: CZ00034550</p><p>ČSOB a.s., č. ú. 746873/0300</p><small>OR Městský soud v Praze, oddíl Dr XCVIII, vložka 254</small></div></div>
<h1>PŘEDÁVACÍ PROTOKOL K ZAPŮJČENÍ KLÍČŮ</h1><div class="object">${esc(objectLabel)}</div>
<p>Dnešního dne byly panu/paní: <strong>${esc(loan.borrower_name)}</strong></p><p>Firma*: <strong>${esc(loan.borrower_company||"....................................................................................")}</strong></p><p>Telefonní číslo*: <strong>${esc(loan.borrower_phone||"")}</strong></p><p>E-mail: <strong>${esc(loan.borrower_email||"....................................................................................")}</strong></p>
<p>Předány klíče od: <strong>${esc(objectLabel)}</strong></p><p class="keys">${esc(loan.key_description)}</p>
<p class="declaration">Držitel svěřených klíčů je povinen o svěřené klíče náležitě pečovat, zejména zabránit jejich ztrátě či zneužití, a bere na vědomí, že v případě ztráty bude povinen uhradit náklady spojené s nutnou opravou uzamykacího systému.</p><p><strong>Ztrátu je nutné okamžitě nahlásit.</strong></p>
<p>Klíče vrátit do kanceláře: <strong>${esc(loan.return_office||"................................")}</strong></p>
<p>Předáno dne: ${loan.handover_date_explicit!==false?`<strong>${esc(handoverDate)}</strong>`:`<span style="display:inline-block;min-width:175px;border-bottom:1px solid #222;height:16px;vertical-align:baseline;">&nbsp;</span>`}</p><div class="signatures"><div><b>Předal za SBD Praha 8</b><div class="signmark">${signatureSrc?`<img class="signimage" src="${signatureSrc}" alt="Podpis předávajícího"/>`:""}<img class="stampimage" src="${stampImage}" alt="Razítko SBD Praha 8"/></div><div class="line"></div><small>${esc(signerName||"Jméno předávajícího")} – podpis a razítko</small></div><div><b>Převzal</b><div class="line"></div><small>Podpis vypůjčitele</small></div></div>
<p class="footnote">*Uveďte alespoň jeden kontakt. Telefonní číslo je v evidenci FOXA povinné.</p><footer><span>Tel.: 284 682 814, 284 682 046<br/>Web: www.sbd8.cz</span><span>Stavební bytové družstvo Praha 8<br/>E-mail: info@sbd8.cz</span></footer></article>`;
  const style=`.document{background:white!important;color:#171717!important;font:13px/1.55 Arial,sans-serif;padding:12mm}.letterhead{height:auto!important;display:flex;gap:22px;align-items:flex-start;border-bottom:1px solid #888;padding-bottom:12px}.letterhead img{width:65px;height:87px;object-fit:contain}.letterhead p{margin:0;font-size:10px}.letterhead strong{font-size:12px}.letterhead small{font-size:9px}h1{text-align:center;font-size:17px;margin:28px 0 4px}.object{text-align:center;margin-bottom:30px}.document>p{margin:13px 0}.keys{min-height:38px;border-bottom:1px dotted #777}.declaration{text-align:justify;margin-top:35px!important}.signatures{display:grid;grid-template-columns:1fr 1fr;gap:40px;margin-top:45px}.signmark{height:70px;display:flex;align-items:end;gap:8px;justify-content:center}.signimage{max-width:125px;max-height:58px;object-fit:contain}.stampimage{max-width:120px;max-height:66px;object-fit:contain}.line{height:3px;border-bottom:1px dotted #444}.signatures small{display:block;margin-top:7px}.footnote{font-size:9px;margin-top:28px!important}footer{display:flex;justify-content:space-between;border-top:1px solid #777;margin-top:25px;padding-top:8px;font-size:9px}footer span:last-child{text-align:right}@media print{@page{size:A4;margin:14mm}}`;
  const host=document.createElement("div");host.style.cssText="position:fixed;left:-12000px;top:0;width:794px;background:#fff;color:#172d3d;z-index:-1";host.innerHTML="<style>"+style+"</style>"+body;document.body.appendChild(host);
  try{
   await html2pdf().set({margin:[14,10,14,10],filename,image:{type:"jpeg",quality:0.98},html2canvas:{scale:2,backgroundColor:"#fff",scrollY:0},jsPDF:{unit:"mm",format:"a4",orientation:"portrait"},pagebreak:{mode:["css","legacy"],avoid:["section",".signatures"]}}).from(host.querySelector(".document")).save();
  }catch(e){setError("PDF protokol se nepodařilo vytvořit: "+e.message)}
  finally{host.remove();setPdfBusy(false)}
 };
 const confirmReturn=async()=>{if(!returning||busy)return;const dt=new Date(returnDate);if(Number.isNaN(dt.getTime())||dt<new Date(returning.loaned_at)||dt>new Date(Date.now()+300000)){setError("Neplatné datum vrácení.");return}if(returnMode==="partial"&&(!partialReturned.trim()||!partialRemaining.trim()||partialRemaining.trim()===(returning.key_description||"").trim())){setError("Vyplň vrácené klíče a upravený seznam těch, které zůstávají vypůjčené.");return}setBusy(true);setError("");let e=null,changed=true;if(returnMode==="partial"){const result=await supabase.rpc("isys_key_loan_partial_return",{p_loan_id:returning.id,p_returned:partialReturned.trim(),p_remaining:partialRemaining.trim(),p_returned_at:dt.toISOString()});e=result.error}else{const result=delegation?await supabase.rpc("foxa_delegated_key_loan_return",{p_loan_id:returning.id,p_returned_at:dt.toISOString()}):await supabase.from("key_loans").update({returned_at:dt.toISOString()}).eq("id",returning.id).is("returned_at",null).select("id");e=result.error;changed=delegation?result.data===true:!!result.data?.length}if(e)setError("Vrácení se nepodařilo uložit: "+e.message);else if(!changed)setError("Záznam již byl vrácen nebo změněn. Obnov přehled.");else{setNotice(returnMode==="partial"?"Částečné vrácení bylo zaznamenáno. Zbývající klíče jsou stále vypůjčené.":"Vrácení klíčů bylo zaznamenáno.");setReturning(null);await load();if(returnMode!=="partial"&&returning.borrower_email){const {error:mailError}=await supabase.functions.invoke("foxa-key-loan-email",{body:{loan_id:returning.id,kind:"return_receipt"}});if(mailError)setNotice("Vrácení bylo uloženo, ale e-mailovou stvrzenku se nepodařilo odeslat.")}}setBusy(false)};
 const authorName=id=>!id?"Neuvedeno":String(id)===String(userId)?(accountDirectory.find(u=>u.id===id)?.display_name||currentAccountName||"Já"):(accountDirectory.find(u=>u.id===id)?.display_name||accountDirectory.find(u=>u.id===id)?.email||"Uživatel "+String(id).slice(0,8));
 const canEditLoan=r=>!r.protocol_signed_at&&(isAdmin||!!(r.issued_by&&String(r.issued_by)===String(userId)));
 const openEditLoan=r=>{if(r.protocol_signed_at){setError("Podepsaný protokol: výpůjčku nelze upravit.");return;}setEditingLoan(r);setEditFields({building_id:String(r.building_id||byId[r.key_id]?.building_id||""),borrower_name:r.borrower_name||"",key_description:r.key_description||"",loaned_at:r.loaned_at?new Date(new Date(r.loaned_at).getTime()-new Date(r.loaned_at).getTimezoneOffset()*60000).toISOString().slice(0,16):localTime(),notes:r.notes||"",return_office:r.return_office||""});setError("")};
 const saveEditLoan=async event=>{
  event.preventDefault();if(!editingLoan||!editFields||busy)return;
  if(editingLoan.protocol_signed_at){setError("Podepsaný protokol: výpůjčku nelze upravit.");return;}
  if(!editFields.building_id||!editFields.borrower_name.trim()||!editFields.key_description.trim()){setError("Vyplň objekt, vypůjčitele a klíče.");return}
  const date=new Date(editFields.loaned_at);if(Number.isNaN(date.getTime())){setError("Neplatné datum výpůjčky.");return}
  setBusy(true);setError("");
  const payload={building_id:editFields.building_id,borrower_name:editFields.borrower_name.trim(),key_description:editFields.key_description.trim(),loaned_at:date.toISOString(),notes:editFields.notes.trim()||null,return_office:editFields.return_office==="__other__"?null:editFields.return_office.trim()||null};
  const {data,error:e}=await supabase.from("key_loans").update(payload).eq("id",editingLoan.id).is("returned_at",null).is("protocol_signed_at",null).select("id");
  if(e)setError("Úprava výpůjčky selhala: "+e.message);
  else if(!data?.length)setError("Výpůjčku nelze upravit. Možná už byla vrácena nebo nemáš oprávnění.");
  else{setEditingLoan(null);setEditFields(null);setNotice("Výpůjčka byla upravena.");await load()}
  setBusy(false);
 };
 const unlockProtocol=async r=>{
  if(!isAdmin||busy||!r.protocol_signed_at)return;
  if(!window.confirm("Odemknout podepsaný předávací protokol? Potvrzení podpisu bude zrušeno, operace se zaznamená do historie a výpůjčku bude možné upravit."))return;
  setBusy(true);setError("");
  const {data,error:e}=await supabase.from("key_loans").update({protocol_signed_at:null,protocol_signed_by:null}).eq("id",r.id).eq("protocol_signed_at",r.protocol_signed_at).select("id");
  if(e)setError("Odemčení se nezdařilo: "+e.message);
  else if(!data?.length)setError("Záznam byl mezitím změněn. Obnov přehled.");
  else{setNotice("Výpůjčka byla administrátorem odemčena. Odemčení je zaznamenáno v historii.");await load();}
  setBusy(false);
 };
 const signProtocol=async r=>{
  if(busy||r.protocol_signed_at||r.protocol_type!=="handover")return;
  if(!window.confirm("Potvrdit, že předávací protokol byl podepsán? Výpůjčku poté nebude možné upravit ani smazat."))return;
  setBusy(true);setError("");
  const {data,error:e}=await supabase.from("key_loans").update({protocol_signed_at:new Date().toISOString(),protocol_signed_by:userId}).eq("id",r.id).is("protocol_signed_at",null).is("returned_at",null).select("id");
  if(e)setError("Podpis se nepodařilo potvrdit: "+e.message);
  else if(!data?.length)setError("Potvrzení nebylo uloženo. Obnov přehled.");
  else{setNotice("Protokol byl označen jako podepsaný a výpůjčka je uzamčena.");await load();}
  setBusy(false);
 };
 const deleteLoan=async()=>{
  if(!deletingLoan||busy||!isAdmin)return;
  setBusy(true);setError("");
  const {data,error:e}=await supabase.from("key_loans").delete().eq("id",deletingLoan.id).select("id");
  if(e)setError("Smazání výpůjčky selhalo: "+e.message);
  else if(!data?.length)setError("Záznam se nepodařilo smazat. Zkontroluj oprávnění.");
  else{setDeletingLoan(null);setNotice("Záznam výpůjčky byl odstraněn bez označení vrácení.");await load()}
  setBusy(false);
 };
 const loanBuilding=r=>r.building_id||byId[r.key_id]?.building_id;
 const loanKeys=r=>r.key_description||keyName(byId[r.key_id]);
 const visible=rows.filter(r=>{
  if(filter==="active"&&r.returned_at)return false;
  if(filter==="returned"&&!r.returned_at)return false;
  if(buildingFilter&&String(loanBuilding(r))!==buildingFilter)return false;
  if(dateFrom&&r.loaned_at.slice(0,10)<dateFrom)return false;
  if(dateTo&&r.loaned_at.slice(0,10)>dateTo)return false;
  return [names[loanBuilding(r)],r.borrower_name,loanKeys(r),r.notes].join(" ").toLocaleLowerCase("cs").includes(search.toLocaleLowerCase("cs"));
 });
 const buildingNumbers=Object.fromEntries(buildings.map(b=>[String(b.id),String(b.object_number||"").trim()]));
 const orderedVisible=[...visible].sort((a,b)=>{
  if(loanSort==="newest")return new Date(b.loaned_at)-new Date(a.loaned_at);
  const left=buildingNumbers[String(loanBuilding(a))]||"";
  const right=buildingNumbers[String(loanBuilding(b))]||"";
  if(!left&&!right)return new Date(b.loaned_at)-new Date(a.loaned_at);
  if(!left)return 1;
  if(!right)return -1;
  const cmp=left.localeCompare(right,"cs",{numeric:true,sensitivity:"base"});
  return (loanSort==="center_asc"?cmp:-cmp)||(new Date(b.loaned_at)-new Date(a.loaned_at));
 });
 const hasExtraFilters=!!(buildingFilter||dateFrom||dateTo||search);

 return <div className={terminalMode ? "keys-module foxa-keys-field foxa-keys-mode-"+fieldMode : "keys-module"}><input ref={protocolScanInputRef} type="file" accept="application/pdf,.pdf" style={{display:"none"}} onChange={uploadProtocolScan}/><div className="foxa-keys-export-mobile"><button type="button" className="secondarybutton" disabled={backupBusy} onClick={downloadExcelBackup}>{backupBusy?"Připravuji zálohu…":"↓ Export výpůjček (Excel)"}</button></div>{terminalMode&&<><div className="foxa-keys-field-home">
 <div className="foxa-keys-field-banner"><div className="foxa-keys-field-eyebrow">FOXA FIELD / CENTRÁLNÍ REGISTR KLÍČŮ</div><div className="foxa-keys-field-banner-main"><span className="foxa-keys-field-emblem" aria-hidden="true">⚿</span><div><h2>Centrální registr klíčů</h2><p>Výpůjčky a vrácení klíčů</p></div></div></div>
 <div className="foxa-keys-field-actions"><button type="button" className="foxa-keys-action foxa-keys-action-loan" onClick={()=>{setFieldStep(0);setFieldMode("loan")}}><span className="foxa-keys-action-icon" aria-hidden="true">⚿</span><strong>Půjčit klíče</strong><small>Nová výpůjčka</small><span aria-hidden="true" className="foxa-keys-arrow">→</span></button><button type="button" className="foxa-keys-action foxa-keys-action-loan" onClick={()=>setBulkLoanOpen(true)}><span className="foxa-keys-action-icon" aria-hidden="true">▦</span><strong>Hromadná výpůjčka</strong><small>Více domů najednou</small><span aria-hidden="true" className="foxa-keys-arrow">→</span></button><button type="button" className="foxa-keys-action foxa-keys-action-return" onClick={()=>{setFilter("active");setFieldMode("return")}}><span className="foxa-keys-action-icon" aria-hidden="true">↩</span><strong>Vrátit klíče</strong><small>Ukončit výpůjčku</small><span aria-hidden="true" className="foxa-keys-arrow">→</span></button></div>
 <div className="foxa-keys-field-summary"><div className="foxa-keys-field-summary-title">AKTUÁLNÍ VÝPŮJČKY</div><strong>{rows.filter(r=>!r.returned_at).length}</strong><span>právě vypůjčených</span></div>

 </div><div className="foxa-keys-field-back"><button type="button" onClick={()=>setFieldMode("home")}>‹ Zpět na terminál klíčů</button><span>{fieldMode==="loan"?"Nová výpůjčka":fieldMode==="return"?"Vrácení klíčů":"Přehled výpůjček"}</span><button type="button" className="secondarybutton" disabled={backupBusy} onClick={downloadExcelBackup}>{backupBusy?"Připravuji zálohu…":"↓ Export výpůjček (Excel)"}</button></div></>}{kioskOpen&&<KeyKiosk supabase={supabase} onExit={()=>{setKioskOpen(false);load()}}/>}{!terminalMode&&<div className="pageheading"><div><h1>Centrální registr klíčů</h1><p>Výpůjčky a vrácení klíčů spravovaných objektů</p></div><div className="keys-heading-actions"><button className="secondarybutton" type="button" onClick={()=>setBulkLoanOpen(true)} title="Zapsat výpůjčku klíčů pro více domů najednou">Hromadná výpůjčka</button><button className="primary keys-kiosk-launch" type="button" onClick={()=>setKioskOpen(true)}>▣ Spustit terminál</button><button className="secondarybutton" type="button" onClick={()=>setCatalogOpen(v=>!v)}>Svazky a čárové kódy</button>{isAdmin&&<button className="secondarybutton" type="button" onClick={()=>setBorrowerPanel(v=>!v)}>Správa vypůjčitelů</button>}<button className="secondarybutton" type="button" disabled={backupBusy} onClick={downloadExcelBackup} title="Stáhnout kompletní evidenci včetně vrácených výpůjček, historie částečných vrácení a svazků klíčů">{backupBusy?"Připravuji zálohu…":"↓ Záloha Excel"}</button><button className="secondarybutton" onClick={load} disabled={loading}>Obnovit</button></div></div>}{isAdmin&&borrowerPanel&&<section className="keys-panel keys-borrowers-admin"><h2>Správa vypůjčitelů terminálu</h2><p>Osoby uvedené jako aktivní se zobrazují ve výběru na terminálu.</p><form className="keys-borrowers-form" onSubmit={addBorrower}><input aria-label="Jméno a příjmení nového vypůjčitele" placeholder="Jméno a příjmení" value={borrowerName} onChange={e=>setBorrowerName(e.target.value)} required minLength={2}/><button type="submit" className="primary" disabled={borrowerBusy}>Přidat osobu</button></form><div className="keys-borrowers-list">{borrowerRows.map(person=><div key={person.id}><strong>{person.full_name}</strong><span>{person.active?"Aktivní":"Neaktivní"}</span><button type="button" className="secondarybutton" onClick={()=>editBorrower(person)}>Upravit</button><button type="button" className="secondarybutton" onClick={()=>toggleBorrower(person)}>{person.active?"Deaktivovat":"Aktivovat"}</button></div>)}</div></section>}{catalogOpen&&<section className="keys-panel keys-catalog"><h2>Svazky klíčů a čárové kódy</h2><p>Každý svazek má vlastní jedinečný čárový kód Code 39. Čtečka jej načte jako text a Enter.</p><form className="keys-form" onSubmit={createBundle}><label>Objekt<select required value={newKey.building_id} onChange={e=>setNewKey(v=>({...v,building_id:e.target.value}))}><option value="">Vyber objekt</option>{sorted.map(b=><option key={b.id} value={b.id}>{names[b.id]}</option>)}</select></label><label>Označení svazku<input required maxLength={180} placeholder="Např. Hlavní vchod – svazek 1" value={newKey.label} onChange={e=>setNewKey(v=>({...v,label:e.target.value}))}/></label><label>Interní označení (volitelné)<input maxLength={100} value={newKey.identifier} onChange={e=>setNewKey(v=>({...v,identifier:e.target.value}))}/></label><button className="primary" disabled={catalogBusy}>{catalogBusy?"Ukládám…":"Založit svazek"}</button></form><div className="keys-barcodes">{keys.map(k=><article className="keys-barcode-label" key={k.id}><strong>{k.label}</strong><small>{names[k.building_id]||""}</small><KeyBarcode value={k.barcode||""}/>{isAdmin&&<KeyNfcWriter barcode={k.barcode}/>}</article>)}</div><button type="button" className="secondarybutton keys-print" onClick={printBarcodes}>Vytisknout štítky</button></section>}{error&&<div className="error" role="alert">{error}</div>}{notice&&<div className="notice" role="status">{notice}</div>}{keyReceiptEnabled&&receiptLoans.length>0&&<div className="keys-receipt-action" style={{display:"flex",gap:12,alignItems:"center",flexWrap:"wrap",margin:"12px 0",padding:14,border:"1px solid var(--border,#466479)",borderRadius:12}}><strong>Stvrzenka připravena ({receiptLoans.length} objektů)</strong><button type="button" className="primary" onClick={()=>{if(!printKeyReceipt(receiptLoans,buildings))setError("Pro tisk stvrzenky povolte v prohlížeči otevírání oken.");}}>Vytisknout stvrzenku (58 mm)</button><button type="button" className="secondarybutton" onClick={()=>setReceiptLoans([])}>Skrýt</button></div>}<div className="keys-layout"><section className="keys-panel foxa-keys-loan-panel"><h2>Nová výpůjčka</h2>{isAdmin&&<button type="button" className="secondarybutton" onClick={()=>{setBorrowerPanel(v=>!v)}}>Evidence vypůjčitelů</button>}<div className="keys-loan-variants" role="group" aria-label="Typ výpůjčky"><button type="button" className={loanVariant==="standard"?"active":""} aria-pressed={loanVariant==="standard"} onClick={()=>setLoanVariant("standard")}>Běžná výpůjčka</button><button type="button" className={loanVariant==="handover"?"active":""} aria-pressed={loanVariant==="handover"} onClick={()=>setLoanVariant("handover")}>S předávacím protokolem</button><button type="button" className={bulkLoanOpen?"active":""} aria-pressed={bulkLoanOpen} onClick={()=>setBulkLoanOpen(v=>!v)}>Hromadná výpůjčka</button></div>{bulkLoanOpen&&<BulkKeyLoan supabase={supabase} buildings={buildings} defaultOffice={defaultOffice} officeOptions={officeOptions} onCancel={()=>setBulkLoanOpen(false)} onSaved={async result=>{setBulkLoanOpen(false);setNotice(result.emailWarning||("Hromadná výpůjčka byla uložena pro "+result.count+" objektů. "+(result.emailSent?"Souhrnná e-mailová stvrzenka byla odeslána. ":"E-mailová stvrzenka nebyla odeslána (není uveden e-mail). ")+"Každý objekt lze vrátit samostatně."));if(result.loanIds?.length){const {data}=await supabase.from("key_loans").select("*").in("id",result.loanIds);setReceiptLoans(data||[]);}await load();setFieldMode("home");}}/>}{!bulkLoanOpen&&<FieldWizardForm onSubmit={create} className="keys-form" steps={["Objekt a vypůjčitel","Klíče a termín","Potvrzení výpůjčky"]}><div className="keys-building-field"><label>Objekt *</label><KeyBuildingPicker buildings={buildings} value={form.building_id} onChange={id=>setForm(v=>({...v,building_id:id}))}/></div><label>Kdo si klíče půjčil<KeyBorrowerPicker supabase={supabase} value={form.borrower} onChange={name=>setForm(v=>({...v,borrower:name}))} onEmailChange={email=>setForm(v=>({...v,contact_email:email}))}/></label>{loanVariant==="handover"&&<><label>Firma (nepovinné)<input type="text" maxLength={200} autoComplete="organization" value={form.company} onChange={e=>setForm(v=>({...v,company:e.target.value}))} placeholder="Název společnosti"/></label><label>E-mail (nepovinné)<input type="email" maxLength={254} autoComplete="email" value={form.email} onChange={e=>setForm(v=>({...v,email:e.target.value}))} placeholder="kontakt@example.cz"/></label></>}{loanVariant==="handover"&&<label>Telefonní číslo vypůjčitele *<input required type="tel" autoComplete="tel" inputMode="tel" maxLength={22} pattern="[+]?[0-9][0-9 ()-]{7,19}" placeholder="+420 123 456 789" value={form.phone} onChange={e=>setForm(v=>({...v,phone:e.target.value}))}/></label>}<label>E-mail vypůjčitele (z kontaktů nebo ručně)<input type="email" value={form.contact_email} onChange={e=>setForm(v=>({...v,contact_email:e.target.value}))} placeholder="např. jmeno@firma.cz"/></label><label>Jaké klíče<input required maxLength={500} value={form.key_description} onChange={e=>setForm(v=>({...v,key_description:e.target.value}))} placeholder="Např. 2× hlavní vchod, 1× kotelna"/></label><label>Datum a čas vypůjčení (nepovinné)<input type="datetime-local" value={form.borrowed_at} onChange={e=>setForm(v=>({...v,borrowed_at:e.target.value}))}/></label><label>VRÁTIT DO (nepovinné)<input type="date" value={form.return_due_at} onChange={e=>setForm(v=>({...v,return_due_at:e.target.value}))}/></label><label>Kancelář pro vrácení klíčů<select value={form.return_office&&officeOptions.includes(form.return_office)?form.return_office:form.return_office?"__other__":""} onChange={e=>{setOfficeOverridden(true);setForm(v=>({...v,return_office:e.target.value==="__other__"?"__other__":e.target.value}))}}><option value="">Vyber kancelář</option>{officeOptions.map(n=><option key={n} value={n}>Kancelář {n}</option>)}<option value="__other__">Jiná kancelář…</option></select>{(form.return_office==="__other__"||(form.return_office&&!officeOptions.includes(form.return_office)))&&<input maxLength={30} value={form.return_office==="__other__"?"":form.return_office} onChange={e=>setForm(v=>({...v,return_office:e.target.value||"__other__"}))} placeholder="Zadej číslo jiné kanceláře"/>}<small>Výchozí kancelář se vybírá automaticky. Můžeš vybrat jinou ze seznamu nebo ji zadat ručně.</small></label><label>Poznámka (volitelná)<textarea rows="3" value={form.note} onChange={e=>setForm(v=>({...v,note:e.target.value}))}/></label><button className="primary" disabled={busy}>{busy?"Ukládám…":loanVariant==="handover"?"Uložit výpůjčku a vytvořit PDF":"Zapsat výpůjčku"}</button></FieldWizardForm>}</section><section className="keys-panel keys-records foxa-keys-records-panel"><div className="keys-top">
   <h2>Přehled výpůjček</h2>
   <div className="keys-count">{rows.filter(r=>!r.returned_at).length} aktuálně vypůjčených</div>
 </div>
 <div className="keys-tools">
   <div className="keys-tabs" role="group" aria-label="Stav výpůjčky">
     <button type="button" className={filter==="active"?"active":""} aria-pressed={filter==="active"} onClick={()=>setFilter("active")}>Nevrácené</button>
     <button type="button" className={filter==="returned"?"active":""} aria-pressed={filter==="returned"} onClick={()=>setFilter("returned")}>Vrácené</button>
     <button type="button" className={filter==="all"?"active":""} aria-pressed={filter==="all"} onClick={()=>setFilter("all")}>Vše</button>
   </div>
   <input aria-label="Vyhledat výpůjčku" type="search" placeholder="Hledat objekt, osobu nebo klíč…" value={search} onChange={e=>setSearch(e.target.value)}/>
 </div>
 <details className="keys-filter-panel">
   <summary>
     Filtry a řazení
     {(buildingFilter||dateFrom||dateTo||loanSort!=="newest")&&<span className="keys-filter-indicator">Upraveno</span>}
   </summary>
   <div className="keys-filters">
     <label className="keys-building-filter">Objekt
       <select value={buildingFilter} onChange={e=>setBuildingFilter(e.target.value)}>
         <option value="">Všechny objekty</option>
         {sorted.map(b=><option key={b.id} value={String(b.id)}>{names[b.id]}</option>)}
       </select>
     </label>
     <label>Od<input type="date" value={dateFrom} onChange={e=>setDateFrom(e.target.value)}/></label>
     <label>Do<input type="date" min={dateFrom||undefined} value={dateTo} onChange={e=>setDateTo(e.target.value)}/></label>
     <label className="keys-sort-control">Řazení<select aria-label="Řazení výpůjček" value={loanSort} onChange={e=>setLoanSort(e.target.value)}><option value="newest">Data výpůjčky (nejnovější)</option><option value="center_asc">Čísla střediska (vzestupně)</option><option value="center_desc">Čísla střediska (sestupně)</option></select></label>
     {hasExtraFilters&&<button type="button" className="secondarybutton keys-clear-filters" onClick={()=>{setBuildingFilter("");setDateFrom("");setDateTo("");setSearch("")}}>Vymazat filtry</button>}
   </div>
 </details>
 <div className="keys-viewbar">
   <div className="keys-results-count" role="status">Zobrazeno {visible.length} z {rows.length} záznamů</div>
   <div className="keys-view-switch" role="group" aria-label="Zobrazení výpůjček"><button type="button" className={viewMode==="cards"?"active":""} aria-pressed={viewMode==="cards"} onClick={()=>setViewMode("cards")}>▦ Karty</button><button type="button" className={viewMode==="list"?"active":""} aria-pressed={viewMode==="list"} onClick={()=>setViewMode("list")}>☷ Seznam</button></div>
   <button type="button" className="secondarybutton keys-backup-button" onClick={downloadExcelBackup} disabled={backupBusy} title="Exportovat dostupné výpůjčky, vrácení a svazky klíčů do Excelu">{backupBusy?"Připravuji Excel…":"↓ Export Excel"}</button>
   <button type="button" className="secondarybutton keys-refresh-button" onClick={load} disabled={loading} aria-label="Obnovit přehled výpůjček" title="Znovu načíst výpůjčky">{loading?"⟳ Načítám…":"↻ Obnovit"}</button>
 </div>
 {loading?<p>Načítám…</p>:visible.length?<div className={viewMode==="list"?"keys-list keys-list-view":"keys-list keys-card-view"}>{orderedVisible.map(r=><article className="keys-record" key={r.id}><div className="keys-recordhead"><strong>{names[loanBuilding(r)]||"Neznámý objekt"}</strong><span className={r.returned_at?"keys-status returned":"keys-status"}>{r.returned_at?"Vráceno":"Vypůjčeno"}</span></div><div><b>Vypůjčil:</b> {r.borrower_name}</div>{r.protocol_type==="handover"&&<><div><b>Telefon:</b> {r.borrower_phone||"—"}</div><button type="button" className="secondarybutton" disabled={pdfBusy} onClick={()=>exportProtocol(r)}>{pdfBusy?"Vytvářím PDF…":"Stáhnout předávací protokol PDF"}</button>{protocolScans[r.id]&&<button type="button" className="secondarybutton" disabled={!!protocolScanBusy} onClick={()=>openProtocolScan(r)}>Otevřít naskenovaný protokol</button>}{r.protocol_signed_at?<><div className="keys-signed-status" role="status">🔒 Protokol podepsán {fmt(r.protocol_signed_at)} – uzamkl(a): {r.protocol_signed_by?authorName(r.protocol_signed_by):"Neznámý uživatel"} – výpůjčka uzamčena</div>{isAdmin&&<button type="button" className="secondarybutton" disabled={busy} onClick={()=>unlockProtocol(r)}>Odemknout výpůjčku (administrátor)</button>}</>:!r.returned_at&&<button type="button" className="secondarybutton" disabled={busy} onClick={()=>signProtocol(r)}>Označit protokol jako podepsaný</button>}</>}<div><b>Klíče:</b> {loanKeys(r)}</div><div><b>Vypůjčeno:</b> {fmt(r.loaned_at)}</div><div><b>Vrátit do kanceláře:</b> {r.return_office||"Neuvedeno"}</div><div className="keys-issued-by"><b>Zadal(a):</b> {authorName(r.issued_by)}</div>{partialHistory.filter(h=>h.loan_id===r.id).map(h=><div className="keys-partial-history" key={h.id}><b>Částečně vráceno:</b> {h.returned_description} ({fmt(h.returned_at)}) · {authorName(h.recorded_by)}</div>)}{r.returned_at&&<div><b>Vráceno:</b> {fmt(r.returned_at)}</div>}{r.notes&&<div><b>Poznámka:</b> {r.notes}</div>}<div className="keys-record-actions">{(isAdmin||String(r.issued_by)===String(userId))&&r.protocol_type==="handover"&&<button type="button" className="secondarybutton keys-scan-upload-action" disabled={!!protocolScanBusy} onClick={()=>{setProtocolScanTarget(r);protocolScanInputRef.current?.click()}}>{protocolScanBusy===r.id?"Nahrávám PDF…":protocolScans[r.id]?"📎 Nahradit naskenovaný protokol PDF":"📎 Nahrát naskenovaný protokol PDF"}</button>}{!r.returned_at&&<button type="button" className="secondarybutton" onClick={()=>emailBorrower(r)}>✉ Upozornit e-mailem</button>}{isAdmin&&!!r.returned_at&&!!r.borrower_email&&<button type="button" className="secondarybutton" disabled={busy} title={"Odeslat potvrzení na "+r.borrower_email} onClick={()=>resendReturnReceipt(r)}>✉ Znovu odeslat potvrzení o vrácení</button>}{keyReceiptEnabled&&<button type="button" className="secondarybutton" onClick={()=>{const grouped=r.batch_id?rows.filter(x=>x.batch_id===r.batch_id):[r];if(!printKeyReceipt(grouped,buildings))setError("Pro tisk stvrzenky povolte v prohlížeči otevírání oken.");}}>Vytisknout stvrzenku (58 mm){r.batch_id?" – hromadná":""}</button>}{!r.returned_at&&<button type="button" className="secondarybutton" onClick={()=>{setReturning(r);setReturnDate(localTime());setReturnMode("full");setPartialReturned("");setPartialRemaining(loanKeys(r));setError("")}}>Zaznamenat vrácení</button>}{!r.returned_at&&canEditLoan(r)&&<button type="button" className="secondarybutton" onClick={()=>openEditLoan(r)}>Upravit</button>}{isAdmin&&!r.protocol_signed_at&&<button type="button" className="secondarybutton keys-delete-button" onClick={()=>{setDeletingLoan(r);setError("")}}>Smazat</button>}</div></article>)}</div>:<p>Žádné odpovídající výpůjčky.</p>}</section></div>{editingLoan&&editFields&&<div className="overlay"><div className="modal keys-loan-edit" role="dialog" aria-modal="true" aria-label="Upravit výpůjčku"><h2>Upravit výpůjčku</h2><p>Úprava záznamu nemění jeho stav vrácení.</p><form onSubmit={saveEditLoan}><label>Objekt<KeyBuildingPicker buildings={buildings} value={editFields.building_id} onChange={value=>setEditFields(v=>({...v,building_id:value}))}/></label><label>Vypůjčitel<input required value={editFields.borrower_name} onChange={e=>setEditFields(v=>({...v,borrower_name:e.target.value}))}/></label><label>Klíče<input required value={editFields.key_description} onChange={e=>setEditFields(v=>({...v,key_description:e.target.value}))}/></label><label>Datum a čas výpůjčky<input required type="datetime-local" value={editFields.loaned_at} onChange={e=>setEditFields(v=>({...v,loaned_at:e.target.value}))}/></label><label>Kancelář pro vrácení klíčů<select value={officeOptions.includes(editFields.return_office)||!editFields.return_office?editFields.return_office:"__other__"} onChange={e=>setEditFields(v=>({...v,return_office:e.target.value}))}><option value="">Neuvedeno</option>{officeOptions.map(n=><option key={n} value={n}>Kancelář {n}</option>)}<option value="__other__">Jiná kancelář…</option></select>{(editFields.return_office==="__other__"||Boolean(editFields.return_office&&!officeOptions.includes(editFields.return_office)))&&<input maxLength={30} value={editFields.return_office==="__other__"?"":editFields.return_office} placeholder="Zadej číslo kanceláře" onChange={e=>setEditFields(v=>({...v,return_office:e.target.value||"__other__"}))}/>}</label><label>Poznámka<textarea rows={3} value={editFields.notes} onChange={e=>setEditFields(v=>({...v,notes:e.target.value}))}/></label>{error&&<p className="keys-edit-error" role="alert">{error}</p>}<div className="keys-modal-actions"><button type="button" className="secondarybutton" onClick={()=>{setEditingLoan(null);setEditFields(null);setError("")}} disabled={busy}>Zrušit</button><button type="submit" className="primary" disabled={busy}>{busy?"Ukládám…":"Uložit změny"}</button></div></form></div></div>}
 {deletingLoan&&<div className="overlay"><div className="modal keys-loan-delete" role="alertdialog" aria-modal="true" aria-label="Smazat výpůjčku"><h2>Smazat záznam výpůjčky?</h2><p>Výpůjčka osoby <strong>{deletingLoan.borrower_name}</strong> bude trvale odstraněna z evidence, <strong>bez zaznamenání vrácení klíčů</strong>. Tuto akci nelze vrátit.</p>{error&&<p className="keys-edit-error" role="alert">{error}</p>}<div className="keys-modal-actions"><button type="button" className="secondarybutton" disabled={busy} onClick={()=>{setDeletingLoan(null);setError("")}}>Zrušit</button><button type="button" className="keys-confirm-delete" disabled={busy} onClick={deleteLoan}>{busy?"Mažu…":"Trvale smazat"}</button></div></div></div>}
 {returning&&<div className="overlay"><div className="modal keys-return"><h2>Vrácení klíčů</h2><p><strong>{returning.borrower_name}</strong> – {names[loanBuilding(returning)]}</p><p><strong>Aktuálně vypůjčeno:</strong> {loanKeys(returning)}</p><div className="keys-return-mode"><label><input type="radio" name="return-mode" checked={returnMode==="full"} onChange={()=>setReturnMode("full")}/> Vrátit vše</label><label><input type="radio" name="return-mode" checked={returnMode==="partial"} onChange={()=>setReturnMode("partial")}/> Částečné vrácení</label></div>{returnMode==="partial"&&<div className="keys-partial-fields"><label>Právě vrácené klíče<textarea rows={3} value={partialReturned} onChange={e=>setPartialReturned(e.target.value)} placeholder="Např. Vchod, 1× čip"/></label><label>Klíče, které zůstávají vypůjčené<textarea rows={3} value={partialRemaining} onChange={e=>setPartialRemaining(e.target.value)} placeholder="Např. Střecha, technické prostory"/></label><p>Do aktivní výpůjčky se uloží pouze zbývající klíče. Vrácená část se zapíše do historie.</p></div>}{error&&<p className="keys-edit-error" role="alert">{error}</p>}<label>Datum a čas vrácení<input type="datetime-local" required value={returnDate} onChange={e=>setReturnDate(e.target.value)}/></label><div className="actions"><button type="button" className="secondarybutton" onClick={()=>setReturning(null)} disabled={busy}>Zrušit</button><button type="button" className="primary" onClick={confirmReturn} disabled={busy}>{busy?"Ukládám…":returnMode==="partial"?"Potvrdit částečné vrácení":"Potvrdit vrácení"}</button></div></div></div>}</div>;
}
