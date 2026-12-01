import FieldWizardForm from "./FieldWizardForm.jsx";
import React,{useEffect,useState} from "react";
import "./vacation.css";
const calendarMonthFormat = new Intl.DateTimeFormat("cs-CZ", {month:"long",year:"numeric",timeZone:"UTC"});
const calendarDayFormat = new Intl.DateTimeFormat("cs-CZ", {weekday:"short",timeZone:"UTC"});
const dateKey = date => date.toISOString().slice(0,10);
const todayKey = () => new Date().toLocaleDateString("sv-SE", {timeZone:"Europe/Prague"});

const absenceTypes = {
 vacation: {code:"D", label:"Dovolená", color:"#1d4ed8", ink:"#ffffff"},
 sick_day: {code:"SD", label:"Sick day", color:"#fbbf24", ink:"#422006"},
 illness: {code:"N", label:"Nemoc", color:"#b91c1c", ink:"#ffffff"},
 home_office: {code:"HO", label:"Home office", color:"#047857", ink:"#ffffff"},
 free_friday: {code:"VP", label:"Volný pátek", color:"#6d28d9", ink:"#ffffff"},
 holiday: {code:"S", label:"Svátek", color:"#475569", ink:"#ffffff"},
};
const additionalTypes = ["illness", "home_office"];
const emptyAbsence = {kind:"illness", start:"", end:""};

function AbsenceMark({kind}) {
 const {code,label,color,ink} = absenceTypes[kind];
 return <span className="vacation-month-mark" style={{backgroundColor:color,color:ink}}>
  <abbr title={label}>{code}</abbr>
 </span>;
}

function VacationMonth({month, monthDays, entries}) {
 const today = todayKey();
 const holidays = new Set(entries.filter(entry=>entry.kind==="holiday").map(entry=>entry.starts_on));
 const days = Array.from({length:monthDays}, (_, index)=>{
  const date = new Date(month+"-"+String(index+1).padStart(2,"0")+"T00:00:00Z");
  return {key:dateKey(date), number:index+1, weekday:calendarDayFormat.format(date), weekend:[0,6].includes(date.getUTCDay())};
 });
 const byEmployee = new Map();
 for(const entry of entries){
  if(!entry.employee_id)continue;
  if(!byEmployee.has(entry.employee_id)) byEmployee.set(entry.employee_id,{name:entry.employee_name,periods:[]});
  if(entry.starts_on) byEmployee.get(entry.employee_id).periods.push(entry);
 }
 const employees = [...byEmployee.entries()].sort(([,left],[,right])=>left.name.localeCompare(right.name,"cs"));
 const dayClass = day => [day.weekend?"vacation-month-weekend":"",day.key===today?"vacation-month-today":""].filter(Boolean).join(" ");
 return <>
  <div className="vacation-month-scroll" tabIndex={0} role="region" aria-label="Měsíční rozpis nepřítomností">
   <table className="vacation-month-table" aria-label={calendarMonthFormat.format(new Date(month+"-01T00:00:00Z"))}>
    <thead><tr><th scope="col">Zaměstnanec</th>{days.map(day=><th key={day.key} scope="col" className={dayClass(day)}>
     <time dateTime={day.key} aria-current={day.key===today?"date":undefined}><small>{day.weekday}</small>{day.number}</time>{holidays.has(day.key)&&<AbsenceMark kind="holiday"/>}
    </th>)}</tr></thead>
    <tbody>{employees.length ? employees.map(([id,{name,periods}])=><tr key={id}><th scope="row">{name}</th>{days.map(day=>{
     const kinds = new Set(periods.filter(entry=>entry.starts_on<=day.key&&entry.ends_on>=day.key).map(entry=>entry.kind));
     return <td key={day.key} className={dayClass(day)}>{Object.keys(absenceTypes).filter(kind=>kinds.has(kind)).map(kind=><AbsenceMark key={kind} kind={kind}/>)}</td>;
    })}</tr>) : <tr><td colSpan={monthDays+1}>Pro tento měsíc nejsou k dispozici žádné záznamy.</td></tr>}</tbody>
   </table>
  </div>
  <ul className="vacation-month-legend">{Object.entries(absenceTypes).map(([kind,{label}])=><li key={kind}><AbsenceMark kind={kind}/> {label}</li>)}</ul>
 </>;
}

export default function Vacation({supabase,calendarFeedUrl,userId,isAdmin=false}){
 const [requests,setRequests]=useState([]),[settings,setSettings]=useState([]),[users,setUsers]=useState([]); const [sick,setSick]=useState([]),[balanceDays,setBalanceDays]=useState(0),[sickDate,setSickDate]=useState(""),[year,setYear]=useState(new Date().getFullYear());
 const [start,setStart]=useState(""),[end,setEnd]=useState(""),[note,setNote]=useState("");
 const [error,setError]=useState(""),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
 const [config,setConfig]=useState({user:"",manager:"",days:"20"});
 const [month,setMonth]=useState(() => todayKey().slice(0,7));
 const [absence,setAbsence]=useState(emptyAbsence);
 const [calendar,setCalendar]=useState([]);
 const [visibility,setVisibility]=useState({hidden:[],employees:[],can_manage:false});
 const [calendarError,setCalendarError]=useState("");
 const [calendarLoading,setCalendarLoading]=useState(true);
 const [calendarVersion,refreshCalendar]=useState(0);
 const [outlookUrl,setOutlookUrl]=useState("");
 const [linkBusy,setLinkBusy]=useState(false);
 const monthDays = new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).getUTCDate();
 const changeMonth=direction=>setMonth(current=>{
  const date=new Date(current+"-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth()+direction);
  return dateKey(date).slice(0,7);
 });
 useEffect(()=>{
  let active=true;
  setCalendarLoading(true);
  setCalendarError("");
  Promise.all([
   supabase.rpc("foxa_team_absence_month",{p_start:month+"-01",p_end:month+"-"+monthDays}),
   supabase.rpc("foxa_vacation_calendar_visibility")
  ]).then(([team,settings])=>{
   if(!active)return;
   setCalendar(team.data||[]);
   if(settings.data)setVisibility(settings.data);
   setCalendarError((team.error||settings.error)?.message||"");
   setCalendarLoading(false);
  });
  return ()=>{active=false};
 },[supabase,userId,month,monthDays,calendarVersion]);
 const getOutlookLink=async()=>{
  setLinkBusy(true);
  setError("");
  try{
   const {data,error}=await supabase.rpc("foxa_vacation_calendar_link");
   if(error||!data)throw error||new Error("Odkaz se nepodařilo vytvořit.");
   setOutlookUrl(new URL(data+".ics",calendarFeedUrl+"/").toString());
  }catch(e){setError(e.message)}finally{setLinkBusy(false)}
 };
 const dateLabel=value=>new Date(value+"T12:00:00").toLocaleDateString("cs-CZ");
 const load=async()=>{
  const [a,b,s,d]=await Promise.all([supabase.from("vacation_requests").select("*").eq("user_id",userId).in("status",["approved","recorded"]).gte("ends_on",year+"-01-01").lte("starts_on",year+"-12-31").order("created_at",{ascending:false}),supabase.from("vacation_settings").select("*"),supabase.from("sick_days").select("*").order("day",{ascending:false}),supabase.rpc("foxa_vacation_balance_days",{p_year:year})]);
  if(a.error||b.error||s.error||d.error){setError((a.error||b.error||s.error||d.error).message);return}
  setRequests(a.data||[]);setSettings(b.data||[]);setSick(s.data||[]);setBalanceDays(Number(d.data||0));
  if(isAdmin){const u=await supabase.rpc("isys_list_users");if(!u.error)setUsers(u.data||[])}
 };
 useEffect(()=>{load()},[userId,isAdmin,year]);
 const perform=async(action)=>{
  setBusy(true);setError("");setMessage("");
  try{const {error}=await action();if(error)throw error;setMessage("Změna byla uložena.");await load();refreshCalendar(v=>v+1)}
  catch(e){setError(e.message||"Operace se nezdařila.")}finally{setBusy(false)}
 };
 const recordAbsence=e=>{
  e.preventDefault();
  perform(async()=>{
   const result=await supabase.rpc("foxa_record_absence",{
    p_kind:absence.kind,p_start:absence.start,p_end:absence.end||absence.start
   });
   if(!result.error){
    setMonth(absence.start.slice(0,7));
    setAbsence(emptyAbsence);
   }
   return result;
  });
 };
 const cancelAbsence=id=>{
  if(window.confirm("Opravdu zrušit záznam nepřítomnosti?")){
   perform(()=>supabase.rpc("foxa_cancel_absence",{p_id:id}));
  }
 };
 const setEmployeeHidden=(id,hidden)=>perform(()=>supabase.rpc("foxa_set_vacation_calendar_hidden",{
  p_user_id:id,p_hidden:hidden
 }));
 const hiddenEmployees=new Set(visibility.hidden);
 const calendarEmployees=[...visibility.employees].sort((a,b)=>a.name.localeCompare(b.name,"cs"));
 const ownAbsences=calendar.filter(entry=>entry.own_absence_id)
  .sort((left,right)=>left.starts_on.localeCompare(right.starts_on));
 const submit=e=>{e.preventDefault();perform(async()=>{const r=await supabase.rpc("foxa_record_vacation",{p_start:start,p_end:end,p_note:note});if(!r.error){setStart("");setEnd("");setNote("")}return r})};
 const cancelVacation=r=>{if(window.confirm("Opravdu zrušit záznam dovolené?"))perform(()=>supabase.rpc("foxa_cancel_vacation",{p_id:r.id}))};
 const save=e=>{e.preventDefault();perform(()=>supabase.rpc("isys_vacation_settings_save",{p_user:config.user,p_manager:config.manager||null,p_days:Number(config.days)}))};

 const printRequest=r=>{
  const escape=value=>String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  const date=value=>value?new Date(value+"T12:00:00").toLocaleDateString("cs-CZ"):"";
  const applicant=r.user_id===userId?(users.find(u=>u.id===userId)?.display_name||users.find(u=>u.id===userId)?.full_name||""):(users.find(u=>u.id===r.user_id)?.display_name||users.find(u=>u.id===r.user_id)?.full_name||"");
  const html=`<!doctype html><html lang="cs"><head><meta charset="utf-8"><title>Dovolenka</title><style>
  @page{size:A4 portrait;margin:0}
  *{box-sizing:border-box}
  html,body{margin:0;padding:0;font-family:Arial,Helvetica,sans-serif;color:#101010}
  body{background:#e9edf1}
  .sheet{width:148mm;height:105mm;background:white;margin:18px 0 0 18px;padding:4mm 3.5mm 2.5mm;overflow:hidden;box-shadow:0 2px 14px #0002}
  h1{font-size:14.2pt;font-weight:900;line-height:1;margin:0 0 1.4mm 0;letter-spacing:-.4px}
  .form{width:100%;height:88mm;border:1.1px solid #111;border-radius:3.5mm 0 3.5mm 0;overflow:hidden;display:flex;flex-direction:column;font-size:7.7pt;line-height:1.18}
  .line{display:grid;flex-shrink:0;border-bottom:1px solid #111}
  .line:last-child{border-bottom:0}
  .blue{background:#b8ddf3;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .top{grid-template-columns:58% 17% 25%;height:14.1mm}
  .top .cell:not(:last-child),.triple .cell:not(:last-child),.double .cell:first-child{border-right:1px solid #111}
  .cell{padding:1.2mm 1.4mm;min-width:0}
  .cell .value{margin-top:1.3mm;font-size:8.4pt;font-weight:600;overflow-wrap:anywhere}
  .leave{height:14.2mm;display:flex;flex-direction:column;justify-content:space-between;border-bottom:1px solid #111}
  .section{font-size:10pt;font-weight:800;padding:1mm 1.4mm 0}
  .period{padding:0 1.4mm 1.4mm;white-space:nowrap;font-size:7.3pt;letter-spacing:-.12px}
  .blank{display:inline-block;border-bottom:1px dotted #111;text-align:center;font-weight:600;min-width:12mm}
  .blank.date{min-width:19mm}
  .blank.hours{min-width:9mm}
  .statement{display:block;height:14.1mm;padding:1.4mm;line-height:1.3;font-size:7.55pt}
  .double{grid-template-columns:1fr 1fr;height:10.5mm}
  .triple{grid-template-columns:1fr 1fr 1fr;height:14.5mm}
  .last{flex:1;min-height:10mm}
  .actions{margin:12px 0 0 18px}
  .actions button{padding:9px 14px;cursor:pointer}
  @media print{
   html,body{width:210mm;height:297mm;background:white;margin:0;overflow:hidden}
   .sheet{margin:0;width:148mm;height:105mm;box-shadow:none;break-inside:avoid;page-break-inside:avoid}
   .actions{display:none}
  }
  </style></head><body><main class="sheet"><h1>DOVOLENKA</h1><div class="form">
  <div class="line top blue"><div class="cell">Příjmení, jméno, titul<div class="value">${escape(applicant)}</div></div><div class="cell">Osobní číslo</div><div class="cell">Útvar</div></div>
  <div class="leave blue"><div class="section">Čerpání dovolené</div><div class="period">za kalendářní rok <span class="blank">${escape(r.starts_on?.slice(0,4))}</span> a to od <span class="blank date">${escape(date(r.starts_on))}</span> do <span class="blank date">${escape(date(r.ends_on))}</span> včetně, tj. <span class="blank hours">&nbsp;</span> hodin z prac. doby</div></div>
  <div class="line statement">Zaměstnanec se zaměstnavatelem se <strong>dohodli – nedohodli</strong>, že z technických důvodů výplata mzdy nebo platu splatná během dovolené nebude vyplacena před nástupem dovolené, ale bude poukázána v nejbližším pravidelném termínu výplaty mzdy nebo platu na účet zaměstnance nebo poukázána na jeho adresu.</div>
  <div class="line double"><div class="cell">Datum</div><div class="cell">Podpis zaměstnavatele</div></div>
  <div class="line double"><div class="cell">Datum</div><div class="cell">Podpis zaměstnance</div></div>
  <div class="line triple blue"><div class="cell">Skutečný nástup<br/>dovolené</div><div class="cell">Z této dovolené skutečně<br/>čerpáno hodin z pracovní doby</div><div class="cell">Nástup do zaměstnání<br/>po dovolené</div></div>
  <div class="line double last"><div class="cell">Podpis vedoucího</div><div class="cell">Za personální útvar</div></div>
  </div></main><div class="actions"><button onclick="window.print()">Tisk / Uložit jako PDF</button></div></body></html>`;
  const win=window.open("","_blank");
  if(!win){setError("Prohlížeč zablokoval nové okno. Povolte vyskakovací okna pro FOXA.");return}
  win.document.open();win.document.write(html);win.document.close();win.focus();
 };
 const mySettings=settings.find(s=>s.user_id===userId);
 const entitlement=Number(mySettings?.annual_days||0);
 const sickUsed=sick.filter(x=>x.user_id===userId&&x.status==="used"&&x.day.startsWith(String(year))).length;
 const recordSick=e=>{e.preventDefault();perform(()=>supabase.rpc("isys_sick_day_use",{p_day:sickDate}))};
 const cancelSick=x=>{if(window.confirm("Opravdu zrušit sick day?"))perform(()=>supabase.rpc("isys_sick_day_cancel",{p_id:x.id}))};
 const Balance=({title,total,used})=><section className="vacation-panel vacation-balance">
  <h2>{title}</h2><div className="vacation-balance-body"><div className="vacation-donut" role="img" aria-label={title+": "+used+" vyčerpáno z "+total} style={{background:total>0?`conic-gradient(var(--vacation-used,#377bd6) 0 ${Math.min(100,used/total*100)}%,var(--vacation-free,#dce7f3) ${Math.min(100,used/total*100)}% 100%)`:"var(--vacation-free,#dce7f3)"}}><div><strong>{Math.max(0,total-used).toLocaleString("cs-CZ")}</strong><small>zbývá</small></div></div><div className="vacation-stats"><p>Nárok <strong>{total.toLocaleString("cs-CZ")} dnů</strong></p><p>Evidováno <strong>{used.toLocaleString("cs-CZ")} dnů</strong></p><p>Zbývá <strong>{Math.max(0,total-used).toLocaleString("cs-CZ")} dnů</strong></p></div></div>
 </section>;
 return <div className="vacation"><div className="pageheading"><div><h1>Dovolené</h1><p>Evidence dovolených, nepřítomností a home office.</p></div><button className="secondarybutton" onClick={()=>{load();refreshCalendar(v=>v+1)}}>Obnovit</button></div>
 <section className="vacation-panel vacation-month-panel">
  <h2>Týmový kalendář</h2>
  <div className="vacation-month-toolbar">
   <button type="button" className="secondarybutton" aria-label="Předchozí měsíc" onClick={()=>changeMonth(-1)}>‹</button>
   <label>Měsíc <input type="month" value={month} onChange={e=>{if(/^\d{4}-\d{2}$/.test(e.target.value))setMonth(e.target.value)}}/></label>
   <button type="button" className="secondarybutton" aria-label="Další měsíc" onClick={()=>changeMonth(1)}>›</button>
   <button type="button" className="secondarybutton" onClick={()=>setMonth(todayKey().slice(0,7))}>Tento měsíc</button>
   <button type="button" className="secondarybutton vacation-month-outlook" onClick={getOutlookLink} disabled={linkBusy}>Odběr v Outlooku</button>
  </div>
  {outlookUrl&&<div>
   <p>V Outlooku zvolte <strong>Přidat kalendář → Přihlásit se k odběru z webu</strong> a vložte tento odkaz.</p>
   <p>Kalendář může zobrazit každý, kdo má tento odkaz.</p>
   <label>Odkaz na kalendář<input readOnly value={outlookUrl} onFocus={e=>e.target.select()}/></label>
   <button type="button" className="secondarybutton" onClick={async()=>{
    try{await navigator.clipboard.writeText(outlookUrl);setMessage("Odkaz byl zkopírován.")}
    catch{setError("Odkaz označte a zkopírujte ručně.")}
   }}>Zkopírovat odkaz</button>
  </div>}
  {calendarLoading?<p role="status">Načítání kalendáře…</p>:calendarError?<p role="alert">{calendarError}</p>:
   <VacationMonth month={month} monthDays={monthDays}
    entries={calendar.filter(entry=>!hiddenEmployees.has(entry.employee_id))}/>}
  {visibility.can_manage&&<details className="vacation-calendar-visibility">
   <summary>Viditelnost zaměstnanců ({hiddenEmployees.size} skrytých)</summary>
   <div className="vacation-calendar-visibility-list">
    {calendarEmployees.map(employee=><label key={employee.id}>
     <input type="checkbox" checked={!hiddenEmployees.has(employee.id)}
      disabled={busy||calendarLoading||Boolean(calendarError)}
      onChange={e=>setEmployeeHidden(employee.id,!e.target.checked)}/>
     {employee.name}
    </label>)}
   </div>
  </details>}
 </section>
 <div className="vacation-year"><label>Rok <select value={year} onChange={e=>setYear(Number(e.target.value))}>{[year-1,year,year+1].map(y=><option key={y} value={y}>{y}</option>)}</select></label></div>
 <div className="vacation-grid"><Balance title="Dovolená" total={entitlement} used={balanceDays}/><Balance title="Sick days" total={3} used={sickUsed}/></div>
 {error&&<div className="error" role="alert">{error}</div>}{message&&<div className="notice" role="status">{message}</div>}
 <div className="vacation-grid"><section className="vacation-panel"><h2>Zapsat dovolenou</h2><p>Roční nárok: <strong>{mySettings?.annual_days??"nenastaven"} dnů</strong></p><FieldWizardForm onSubmit={submit} steps={["Termín dovolené","Poznámka","Zápis dovolené"]}><label>Od<input required type="date" value={start} onChange={e=>setStart(e.target.value)}/></label><label>Do<input required type="date" min={start||undefined} value={end} onChange={e=>setEnd(e.target.value)}/></label><label>Poznámka<textarea maxLength={2000} rows={3} value={note} onChange={e=>setNote(e.target.value)}/></label><button className="primary" disabled={busy}>Zapsat dovolenou</button></FieldWizardForm><small>Počet dnů se počítá podle Po–Pá bez českých státních svátků. Individuální rozvrhy zatím nejsou zohledněny.</small></section>
 <section className="vacation-panel"><h2>Sick days – 3 dny ročně</h2><FieldWizardForm onSubmit={recordSick} steps={["Datum čerpání","Kontrola","Potvrzení"]}><label>Datum čerpání<input type="date" required value={sickDate} onChange={e=>setSickDate(e.target.value)}/></label><button className="primary" disabled={busy||sickUsed>=3||!sickDate||!sickDate.startsWith(String(year))}>Zaznamenat sick day</button></FieldWizardForm><small>Sick day se eviduje jako nepřítomnost, nikoliv odpracované hodiny. Neplatí pro víkendy a státní svátky.</small><div className="vacation-list">{sick.filter(x=>x.user_id===userId&&x.day.startsWith(String(year))&&x.status==="used").map(x=><article key={x.id} className="vacation-item"><span>{x.day} · Sick day</span><button className="secondarybutton" disabled={busy} onClick={()=>cancelSick(x)}>Zrušit</button></article>)}</div></section>
 <section className="vacation-panel">
  <h2>Zapsat další nepřítomnost nebo home office</h2>
  <form className="vacation-absence-form" onSubmit={recordAbsence}>
   <label>Typ záznamu<select value={absence.kind} onChange={e=>setAbsence({...absence,kind:e.target.value,end:""})}>
    {additionalTypes.map(kind=><option key={kind} value={kind}>{absenceTypes[kind].label}</option>)}
   </select></label>
   <label>Od<input type="date" required value={absence.start}
    onChange={e=>setAbsence({...absence,start:e.target.value,end:absence.end>=e.target.value?absence.end:""})}/></label>
   <label>Do (volitelné)<input type="date" min={absence.start||undefined} value={absence.end}
    onChange={e=>setAbsence({...absence,end:e.target.value})}/></label>
   <button className="primary" disabled={busy}>Uložit záznam</button>
  </form>
  <h3>Moje další záznamy ve vybraném měsíci</h3>
  {!calendarLoading&&!calendarError&&(ownAbsences.length?<div className="vacation-list">{ownAbsences.map(entry=>
   <article className="vacation-item" key={entry.own_absence_id}>
    <div><strong>{absenceTypes[entry.kind].label}</strong><span>{dateLabel(entry.starts_on)}{entry.starts_on!==entry.ends_on&&" – "+dateLabel(entry.ends_on)}</span></div>
    <button type="button" className="secondarybutton" disabled={busy} onClick={()=>cancelAbsence(entry.own_absence_id)}>Zrušit</button>
   </article>)}</div>:<p>V tomto měsíci nemáte žádné další záznamy.</p>)}
 </section>
 {isAdmin&&<section className="vacation-panel"><h2>Nastavení zaměstnance</h2><FieldWizardForm onSubmit={save} steps={["Zaměstnanec","Nastavení","Potvrzení"]}><label>Zaměstnanec<select required value={config.user} onChange={e=>{const id=e.target.value,s=settings.find(x=>x.user_id===id);setConfig({user:id,manager:s?.manager_id||"",days:String(s?.annual_days??20)})}}><option value="">Vyber zaměstnance</option>{users.map(u=><option key={u.id} value={u.id}>{u.display_name||u.email}</option>)}</select></label><label>Roční nárok (dny)<input type="number" min="0" max="366" step="0.5" required value={config.days} onChange={e=>setConfig({...config,days:e.target.value})}/></label><button className="primary" disabled={busy||!config.user}>Uložit nastavení</button></FieldWizardForm></section>}
 </div>
 <section className="vacation-panel"><h2>Moje dovolené</h2>
 {!requests.length?<p>Pro tento rok nemáte záznam dovolené.</p>:<div className="vacation-list">{requests.map(r=><article key={r.id} className="vacation-item">
  <div><strong>{dateLabel(r.starts_on)} – {dateLabel(r.ends_on)}</strong><span>{r.days} pracovních dnů</span>{r.note&&<p>{r.note}</p>}</div>
  <div className="vacation-actions"><button type="button" onClick={()=>printRequest(r)}>Tiskopis / PDF</button>
   {r.status==="recorded"&&<button type="button" disabled={busy} onClick={()=>cancelVacation(r)}>Zrušit záznam</button>}
  </div>
 </article>)}</div>}
 </section>
 </div>
}
