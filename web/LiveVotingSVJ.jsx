import React,{useEffect,useRef,useState} from "react";
import * as XLSX from "xlsx";
import ExcelJS from "exceljs";
import QRCode from "qrcode";
import {jsPDF} from "jspdf";
import {parseOwners} from "./VotingSVJ.jsx";
import "./LiveVotingSVJ.css";
import {formatVotingAudit} from "./liveVotingAudit.js";
import LivePaperBallots from "./LivePaperBallots.jsx";
const sourceLabels={paper:"Lístek",mobile:"Mobil",operator:"Ruční zápis"};
const ballotSource=source=>sourceLabels[source]||source;
const fmt=n=>Number(n||0).toLocaleString("cs-CZ",{maximumFractionDigits:3});
const pct=(n,d)=>d?fmt(n/d*100)+" %":"—";
export default function LiveVotingSVJ({supabase,buildings=[],theme="light",paperMode=false,onSwitchMode}){
 const [boardLink,setBoardLink]=useState(""),[objectPickerOpen,setObjectPickerOpen]=useState(false),[voterSearch,setVoterSearch]=useState(""),[attendanceFilter,setAttendanceFilter]=useState("all"),[sessions,setSessions]=useState([]),[meetingId,setMeetingId]=useState(""),[detail,setDetail]=useState(null),[owners,setOwners]=useState([]),[building,setBuilding]=useState(""),[title,setTitle]=useState("Shromáždění SVJ"),[date,setDate]=useState(new Date().toISOString().slice(0,10)),[denominator,setDenominator]=useState(0),[query,setQuery]=useState(""),[motionTitle,setMotionTitle]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[invite,setInvite]=useState(null),[auditOpen,setAuditOpen]=useState(false);
 const [auditActors,setAuditActors]=useState(()=>new Map());
 const auditActorIds=[...new Set((detail?.audit||[]).map(entry=>entry.actor_id).filter(Boolean))].sort().join(",");
 useEffect(()=>{
  let active=true;
  if(auditActorIds){
   supabase.from("profiles").select("id,display_name,full_name").in("id",auditActorIds.split(","))
    .then(({data})=>{
     if(active)setAuditActors(new Map((data||[]).map(profile=>[
      profile.id,profile.display_name?.trim()||profile.full_name?.trim(),
     ])));
    });
  }
  return()=>{active=false};
 },[supabase,auditActorIds]);
 const auditVoters=new Map((detail?.voters||[]).map(voter=>[voter.id,voter]));
 const auditMotions=new Map((detail?.motions||[]).map(motion=>[motion.id,motion]));
 const selectedMeeting=useRef("");
 const requestNumber=useRef(0);
 const call=async(action,payload={},id=meetingId)=>{const {data,error:e}=await supabase.rpc("foxa_live_manage",{p_action:action,p_meeting:id||null,p_payload:payload});if(e)throw Error(e.message);return data};
 const submitPaper=async(payload,id=meetingId)=>{
  const {data,error}=await supabase.rpc("foxa_live_paper_ballot",{p_meeting:id,p_motion:null,p_choice:null,...payload});
  if(error)throw Error(error.message);
  return data;
 };
 const assignPaperCode=voter=>{
  const code=window.prompt("Kód stávajícího lístku. Prázdné pole vrátí párování podle čísla jednotky.",voter.paper_code||"");
  if(code===null)return;
  void perform(async()=>{
   await submitPaper({p_code:code,p_voter:voter.id});
   await refresh();
   setNotice("Kód hlasovacího lístku uložen.");
  });
 };
 const loadList=async()=>{try{setSessions(await call("list"))}catch(e){setError(e.message)}};
 const refresh=async(id=meetingId)=>{
  if(!id||selectedMeeting.current!==id)return;
  const request=++requestNumber.current;
  try{
   const result=await call("detail",{},id);
   if(selectedMeeting.current===id&&request===requestNumber.current)setDetail(result);
  }catch(e){if(selectedMeeting.current===id&&request===requestNumber.current)setError(e.message)}
 };
 useEffect(()=>{loadList()},[]);
 useEffect(()=>{if(!meetingId)return;const interval=setInterval(()=>refresh(meetingId),4000);return()=>clearInterval(interval)},[meetingId]);
 const perform=async(fn)=>{setBusy(true);setError("");try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}};
 const importFile=async file=>{if(!file)return;await perform(async()=>{if(!/\.(xls|xlsx)$/i.test(file.name))throw Error("Nahraj soubor .xls nebo .xlsx");const wb=XLSX.read(await file.arrayBuffer(),{type:"array"});const data=parseOwners(wb);setOwners(data.owners);setDenominator(data.denominator);setNotice(`Načteno ${data.owners.length} vlastníků. ${data.warning||"Před zahájením ověř podíly a spoluvlastnictví."}`)})};
 const create=()=>perform(async()=>{if(!building)throw Error("Vyber objekt");if(!owners.length)throw Error("Nejdříve nahraj prezenční listinu");const result=await call("create",{title,building:building.name||building.address||building.street||String(building.object_number),center:String(building.object_number||""),date,denominator,voters:owners.map(o=>({unit:o.unit,name:o.name,share:o.share}))},null);selectedMeeting.current=result.id;setMeetingId(result.id);await refresh(result.id);await loadList();setNotice("Schůze vytvořena. Před hlasováním ověř účast a podíly.")});
 const action=(name,payload={})=>perform(async()=>{await call(name,payload);await refresh();setNotice("Změna uložena do auditní historie.")});
 const issue=async v=>perform(async()=>{const data=await call("issue_token",{voter:v.id});const url=new URL("vote.html",window.location.href);url.searchParams.set("token",data.token);const qr=await QRCode.toDataURL(url.toString(),{width:230,margin:2});setInvite({name:v.owner_name,unit:v.unit,url:url.toString(),qr});await refresh()});
 const issueBoard=()=>perform(async()=>{if(!meetingId)throw Error("Nejprve vyber schůzi");const {data,error:e}=await supabase.rpc("foxa_live_board_manage",{p_meeting:meetingId,p_enabled:true});if(e)throw Error(e.message);const u=new URL("board.html",window.location.href);u.searchParams.set("board",data.token);setBoardLink(u.toString());setNotice("Informační tabule je připravena. Odkaz uchovej – novým vygenerováním se předchozí zneplatní.")});
 const disableBoard=()=>perform(async()=>{if(!window.confirm("Zneplatnit aktuální odkaz informační tabule?"))return;const {error:e}=await supabase.rpc("foxa_live_board_manage",{p_meeting:meetingId,p_enabled:false});if(e)throw Error(e.message);setBoardLink("");setNotice("Veřejná informační tabule byla vypnuta.")});
 const download=async()=>{if(!detail)return;await perform(async()=>{const w=new ExcelJS.Workbook();w.creator="FOXA";const s=w.addWorksheet("Výsledky");const m=detail.meeting;s.addRow(["Schůze",m.title]);s.addRow(["Objekt",m.building_label]);s.addRow(["Středisko",m.center_number]);s.addRow(["Datum",m.meeting_date]);s.addRow(["Celkový podíl",Number(m.denominator)]);s.addRow(["Aktuální přítomné podíly",presentShare]);s.addRow([]);s.addRow(["Bod","Stav","PRO","PROTI","ZDRŽEL SE","Nehlasoval","PRO % z přítomných","Lístky (počet)","Mobil (počet)","Ruční zápis (počet)","Podíly pro výpočet %"]);for(const motion of detail.motions){const t=tally(motion);s.addRow([motion.title,motion.state,t.PRO,t.PROTI,t["ZDRŽEL SE"],t.none,t.present?t.PRO/t.present:null,t.paper,t.mobile,t.operator,t.present])}s.getColumn(1).width=42;s.getColumn(2).width=24;for(let i=3;i<=11;i++)s.getColumn(i).width=18;for(let i=9;i<=s.rowCount;i++)s.getCell("G"+i).numFmt="0.00%";const v=w.addWorksheet("Účast a hlasy");v.addRow(["Jednotka","Vlastník","Podíl","Přítomen","Zástupce",...detail.motions.map(x=>x.title)]);for(const voter of detail.voters){v.addRow([voter.unit,voter.owner_name,Number(voter.share),voter.present?"ANO":"NE",voter.proxy_name||"",...detail.motions.map(m=>detail.ballots.find(b=>b.motion_id===m.id&&b.voter_id===voter.id)?.choice||"")])}v.columns.forEach(c=>c.width=24);const ballots=w.addWorksheet("Odevzdané hlasy");ballots.addRow(["Bod","Jednotka","Vlastník","Podíl","Hlas","Zdroj","Čas"]);
for(const ballot of detail.ballots){
 const voter=detail.voters.find(x=>x.id===ballot.voter_id);
 const motion=detail.motions.find(x=>x.id===ballot.motion_id);
 ballots.addRow([motion?.title,voter?.unit,voter?.owner_name,Number(voter?.share||0),ballot.choice,ballotSource(ballot.source),ballot.cast_at]);
}
ballots.columns.forEach(c=>c.width=24);const a=w.addWorksheet("Audit");a.addRow(["Čas","Akce","Uživatel","Volič","Detail"]);detail.audit.forEach(x=>a.addRow([x.at,x.action,x.actor_id||"",x.voter_id||"",JSON.stringify(x.details)]));a.columns.forEach(c=>c.width=35);const buffer=await w.xlsx.writeBuffer();const url=URL.createObjectURL(new Blob([buffer],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));const link=document.createElement("a");link.href=url;link.download=`FOXA-hlasovani-${m.center_number||"objekt"}-${m.meeting_date}.xlsx`;link.click();setTimeout(()=>URL.revokeObjectURL(url),3000)})};
 const downloadPdf=()=>{
  if(!detail)return;
  const pdf=new jsPDF({orientation:"landscape"});
  const meeting=detail.meeting;
  const ascii=value=>String(value??"").normalize("NFD").replace(/\p{Diacritic}/gu,"");
  const states={draft:"Priprava",open:"Probiha",closed:"Uzavreno"};
  const header=()=>{
   pdf.setFontSize(17);
   pdf.text("FOXA | Protokol hlasovani SVJ",14,17);
   pdf.setFontSize(10);
   pdf.text(ascii(`${meeting.title} | ${meeting.building_label} | ${meeting.meeting_date}`).slice(0,135),14,25);
   pdf.text(`Aktualni pritomne podily: ${fmt(presentShare)} / ${fmt(meeting.denominator)}`,14,32);
   pdf.text("Prehled po bodech. Jednotlive hlasy a audit jsou v exportu Excel.",14,40);
  };
  header();
  let y=52;
  for(const motion of detail.motions){
   pdf.setFontSize(11);
   const title=pdf.splitTextToSize(ascii(motion.title),265);
   const height=title.length*5+21;
   if(y+height>193){pdf.addPage();header();y=52;pdf.setFontSize(11)}
   pdf.text(title,14,y);
   y+=title.length*5+2;
   const t=tally(motion);
   pdf.setFontSize(9);
   pdf.text(ascii(`${states[motion.state]||motion.state} | PRO: ${fmt(t.PRO)} | PROTI: ${fmt(t.PROTI)} | ZDRZEL SE: ${fmt(t["ZDRŽEL SE"])} | NEHLASOVALO: ${fmt(t.none)} | PODILY CELKEM: ${fmt(t.present)}`),14,y);
   pdf.text(`Pocet zaznamu: listky ${t.paper} | mobil ${t.mobile} | rucni zapis ${t.operator}`,14,y+5);
   y+=14;
  }
  for(let page=1;page<=pdf.getNumberOfPages();page++){
   pdf.setPage(page);
   pdf.setFontSize(9);
   pdf.text(`${page} / ${pdf.getNumberOfPages()}`,283,200,{align:"right"});
  }
  pdf.save(`FOXA-hlasovani-${meeting.center_number||"objekt"}-${meeting.meeting_date}.pdf`);
 };
 const presentShare=detail?.voters.filter(v=>v.present).reduce((s,v)=>s+Number(v.share),0)||0;
 const active=detail?.motions.find(x=>x.id===detail.meeting.active_motion);
 const tally=motion=>{
  const snapshot=motion.present_share_at_open;
  const out={PRO:0,PROTI:0,"ZDRŽEL SE":0,none:0,paper:0,mobile:0,operator:0,present:snapshot==null?presentShare:Number(snapshot)};
  const ballots=new Map(detail.ballots.filter(b=>b.motion_id===motion.id).map(b=>[b.voter_id,b]));
  for(const voter of detail.voters){
   const ballot=ballots.get(voter.id);
   if(!ballot)continue;
   if(snapshot!=null||voter.present)out[ballot.choice]+=Number(voter.share);
   out[ballot.source]+=1;
  }
  out.none=Math.max(0,out.present-out.PRO-out.PROTI-out["ZDRŽEL SE"]);
  return out;
 };
 const filteredVoters=detail?.voters.filter(v=>(attendanceFilter==="all"||(attendanceFilter==="present"?v.present:!v.present))&&[v.unit,v.owner_name,v.proxy_name].join(" ").toLocaleLowerCase("cs-CZ").includes(voterSearch.toLocaleLowerCase("cs-CZ")))||[];
 const filtered=buildings.filter(x=>[x.object_number,x.name,x.address,x.street].join(" ").toLowerCase().includes(query.toLowerCase())).slice(0,100);
 return <main className={"foxa-live "+(theme==="light"?"light":"dark")}><header className="foxa-live-header"><div className="foxa-live-head-copy"><h1>{paperMode?"Hlasování čárovými kódy":"Elektronické hlasování"}</h1><p>{paperMode?"Tisk hlasovacích lístků, skenování a sčítání hlasů podle podílů.":"Shromáždění vlastníků, mobilní hlasování a výsledky podle podílů."}</p></div><div className="foxa-live-head-actions">{onSwitchMode&&<button type="button" className="foxa-live-btn-secondary" onClick={onSwitchMode}>{paperMode?"Elektronické hlasování":"Hlasování čárovými kódy"}</button>}<button className="foxa-live-btn-secondary" onClick={()=>{selectedMeeting.current="";setMeetingId("");setDetail(null);setNotice("");setError("")}}>＋ Nová schůze</button><button className="foxa-live-btn-secondary" onClick={downloadPdf} disabled={!detail||busy}>↓ Protokol PDF</button><button className="foxa-live-btn-primary" onClick={download} disabled={!detail||busy}>↓ Export Excel a audit</button></div></header>
 {error&&<p className="foxa-live-error" role="alert">{error}</p>}{notice&&<p className="foxa-live-notice" role="status">{notice}</p>}
 <section className="foxa-live-panel"><div className="foxa-live-section-title"><span className="foxa-live-step">01</span><div><h2>Správa shromáždění</h2><p>Vyber existující schůzi nebo založ novou z prezenční listiny.</p></div></div><label>Otevřít schůzi<select value={meetingId} onChange={e=>{selectedMeeting.current=e.target.value;setMeetingId(e.target.value);setDetail(null);refresh(e.target.value)}}><option value="">Nová schůze</option>{sessions.map(x=><option value={x.id} key={x.id}>{x.center} · {x.title} ({x.state})</option>)}</select></label>
 {!meetingId&&<div className="foxa-live-grid"><label>Název<input value={title} onChange={e=>setTitle(e.target.value)}/></label><label>Datum<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><div className="foxa-live-object-field"><label htmlFor="foxa-live-object-search">Vyhledat objekt</label><div className="foxa-live-object-search"><input id="foxa-live-object-search" type="search" role="combobox" aria-expanded={objectPickerOpen} aria-controls="foxa-live-object-options" aria-autocomplete="list" autoComplete="off" placeholder="Číslo střediska nebo ulice…" value={query} onFocus={()=>setObjectPickerOpen(true)} onChange={e=>{setQuery(e.target.value);setObjectPickerOpen(true)}} onKeyDown={e=>{if(e.key==="Escape")setObjectPickerOpen(false);if(e.key==="Enter"&&objectPickerOpen&&filtered.length){e.preventDefault();setBuilding(filtered[0]);setQuery("");setObjectPickerOpen(false)}}}/><button type="button" className="foxa-live-object-toggle" aria-label={objectPickerOpen?"Skrýt seznam objektů":"Zobrazit seznam objektů"} onClick={()=>setObjectPickerOpen(v=>!v)}>{objectPickerOpen?"▴":"▾"}</button></div>{building&&<div className="foxa-live-object-selected"><span><strong>Středisko {building.object_number}</strong><small>{building.name||building.address||building.street||"Vybraný objekt"}</small></span><button type="button" className="foxa-live-object-clear" aria-label="Zrušit výběr objektu" onClick={()=>{setBuilding("");setQuery("");setObjectPickerOpen(true)}}>×</button></div>}{objectPickerOpen&&<div id="foxa-live-object-options" className="foxa-live-object-options" role="listbox" aria-label="Objekty FOXA">{filtered.length?filtered.map(x=><button type="button" role="option" aria-selected={String(building?.id)===String(x.id)} className="foxa-live-object-option" key={x.id} onClick={()=>{setBuilding(x);setQuery("");setObjectPickerOpen(false)}}><span className="foxa-live-object-number">{x.object_number||"—"}</span><span className="foxa-live-object-name">{x.name||x.address||x.street||"Objekt bez adresy"}</span>{String(building?.id)===String(x.id)&&<span aria-hidden="true">✓</span>}</button>):<div className="foxa-live-object-empty">Žádný objekt neodpovídá hledání.</div>}</div>}</div><label>Prezenční listina<input type="file" accept=".xls,.xlsx" onChange={e=>importFile(e.target.files?.[0])}/></label><label>Celkový podíl<input type="number" value={denominator} onChange={e=>setDenominator(Number(e.target.value))}/></label><div className="foxa-live-create"><span>{owners.length} importovaných vlastníků</span><button disabled={busy||!owners.length||!building} onClick={create}>Založit schůzi</button></div></div>}
 </section>
 {paperMode&&detail&&<LivePaperBallots key={meetingId+":"+(active?.id||"")} meeting={detail.meeting}
  motion={active} voters={detail.voters} submit={submitPaper} refresh={refresh}/>}
 {detail&&!paperMode&&<section className="foxa-live-panel"><div className="foxa-live-section-title"><span className="foxa-live-step">TV</span><div><h2>Informační tabule pro shromáždění</h2><p>Samostatná stránka pro projektor nebo druhou obrazovku. Zobrazuje účast a výsledky hlasování bez osobních údajů vlastníků.</p></div></div><div className="foxa-live-row"><button onClick={issueBoard} disabled={busy}>{boardLink?"Vygenerovat nový odkaz":"Vytvořit odkaz na tabuli"}</button><button className="foxa-live-btn-secondary" onClick={disableBoard} disabled={busy}>Vypnout tabuli</button></div>{boardLink&&<div className="foxa-live-board-share"><input aria-label="Odkaz na informační tabuli" readOnly value={boardLink} onFocus={e=>e.target.select()}/><div className="foxa-live-row"><button type="button" onClick={()=>window.open(boardLink,"_blank","noopener,noreferrer")}>Otevřít tabuli ↗</button><button className="foxa-live-btn-secondary" onClick={()=>navigator.clipboard.writeText(boardLink)}>Kopírovat odkaz</button></div></div>}<p className="foxa-live-hint">Obrazovka se aktualizuje každé 3 sekundy. Odkaz je přístupový klíč; nesdílej jej mimo účastníky shromáždění. Po obnovení této stránky lze odkaz znovu vygenerovat.</p></section>}
 {detail&&<><section className="foxa-live-metrics"><div><strong>{detail.voters.length}</strong><span>Hlasovacích záznamů</span></div><div><strong>{detail.voters.filter(v=>v.present).length}</strong><span>Prezentovaných záznamů</span></div><div><strong>{pct(presentShare,detail.meeting.denominator)}</strong><span>Podíl přítomných</span><div className="foxa-live-meter"><span style={{width:Math.min(100,presentShare/Number(detail.meeting.denominator)*100||0)+"%"}}/></div></div><div><strong><span className={"foxa-live-state "+detail.meeting.state}>{({draft:"Příprava",open:"Probíhá",closed:"Ukončeno"})[detail.meeting.state]||detail.meeting.state}</span></strong><span>Stav schůze</span></div></section>
 <section className="foxa-live-panel"><div className="foxa-live-row"><div className="foxa-live-section-title"><span className="foxa-live-step">02</span><div><h2>Body programu a výsledky</h2><p>Průběžné výsledky se automaticky obnovují každé 4 sekundy.</p></div></div><button onClick={()=>refresh()}>Obnovit výsledky</button></div><div className="foxa-live-row"><input placeholder="Název hlasovaného bodu" value={motionTitle} onChange={e=>setMotionTitle(e.target.value)}/><button disabled={busy||detail.meeting.state==="closed"||!motionTitle.trim()} onClick={()=>perform(async()=>{await call("add_motion",{title:motionTitle});setMotionTitle("");await refresh()})}>Přidat bod</button></div>
 {detail.motions.length===0&&<div className="foxa-live-empty">Zatím nebyl vytvořen žádný hlasovací bod. Zadej název usnesení a přidej jej.</div>}{detail.motions.map(m=>{const t=tally(m);return <article className="foxa-live-motion" key={m.id}><div className="foxa-live-row"><strong>{m.title}</strong><span>{m.state}</span>{m.state==="draft"&&<button disabled={busy||!!active||detail.meeting.state==="closed"} onClick={()=>action("open_motion",{motion:m.id})}>Spustit hlasování</button>}{m.state==="open"&&<button disabled={busy} onClick={()=>action("close_motion")}>Uzavřít hlasování</button>}</div><div className="foxa-live-tally"><span>PRO: {fmt(t.PRO)} ({pct(t.PRO,t.present)})</span><span>PROTI: {fmt(t.PROTI)}</span><span>ZDRŽEL SE: {fmt(t["ZDRŽEL SE"])}</span><span>Nehlasovalo: {fmt(t.none)}</span><span>Lístky: {t.paper} · Mobil: {t.mobile} · Ruční zápis: {t.operator}</span></div></article>})}
 {detail.meeting.state!=="closed"&&<button disabled={busy||!!active} onClick={()=>{if(window.confirm("Opravdu definitivně uzavřít schůzi?"))action("close_meeting")}}>Uzavřít schůzi</button>}
 <p className="foxa-live-hint">Usnášeníschopnost a schválení usnesení vyhodnoť podle stanov. Uzavřená hlasování nelze znovu otevřít.</p></section>
 <section className="foxa-live-panel"><div className="foxa-live-section-title"><span className="foxa-live-step">03</span><div><h2>Prezenční listina a hlasování</h2><p>Registrace účastníků, plné moci a jednotlivé hlasovací přístupy.</p></div></div><p className="foxa-live-hint">Přítomnost označ až po ověření osoby nebo plné moci. Mobilní odkaz je individuální pro každý hlasovací záznam.</p><div className="foxa-live-filters"><label>Vyhledat vlastníka nebo jednotku<input type="search" placeholder="Jméno, číslo bytu, zástupce…" value={voterSearch} onChange={e=>setVoterSearch(e.target.value)}/></label><label>Docházka<select value={attendanceFilter} onChange={e=>setAttendanceFilter(e.target.value)}><option value="all">Všichni</option><option value="present">Přítomní</option><option value="absent">Nepřítomní</option></select></label><span>{filteredVoters.length} záznamů</span></div><div className="foxa-live-scroll"><table><thead><tr><th>Jednotka</th><th>Vlastník</th><th>Podíl</th><th>Přítomen</th><th>Plná moc / zástupce</th>{paperMode?<th>Kód lístku</th>:<th>Mobil</th>}<th>{active?"Hlas: "+active.title:"Ruční hlas"}</th></tr></thead><tbody>{filteredVoters.map(v=>{const existing=active&&detail.ballots.find(x=>x.motion_id===active.id&&x.voter_id===v.id);return <tr key={v.id}><td>{v.unit}</td><td>{v.owner_name}</td><td>{fmt(v.share)}</td><td><input type="checkbox" disabled={busy||detail.meeting.state==="closed"} checked={v.present} onChange={e=>action("attendance",{voter:v.id,present:e.target.checked,proxy:v.proxy_name||""})}/></td><td><input aria-label={"Zástupce "+v.owner_name} disabled={busy||detail.meeting.state==="closed"} defaultValue={v.proxy_name||""} key={v.id+String(v.proxy_name)} onBlur={e=>{if(e.target.value!==(v.proxy_name||""))action("attendance",{voter:v.id,present:v.present,proxy:e.target.value})}} placeholder="Jméno zástupce"/></td>{paperMode?<td><button type="button" disabled={busy||detail.meeting.state==="closed"} onClick={()=>assignPaperCode(v)}>{v.paper_code||"Přiřadit kód"}</button></td>:<td><button disabled={busy||detail.meeting.state==="closed"} onClick={()=>issue(v)}>QR / odkaz</button></td>}<td>{active&&v.present?<select value={existing?.choice||""} disabled={busy} onChange={e=>{if(e.target.value)action("operator_vote",{voter:v.id,choice:e.target.value})}}><option value="">Nehlasoval</option><option>PRO</option><option>PROTI</option><option>ZDRŽEL SE</option></select>:existing?.choice||"—"}</td></tr>})}</tbody></table></div></section>
 <section className="foxa-live-panel">
  <h2>Auditní historie</h2>
  <button type="button" className="foxa-live-btn-secondary" aria-expanded={auditOpen}
   onClick={()=>setAuditOpen(open=>!open)}>
   {auditOpen?"Skrýt":"Zobrazit"} auditní historii ({detail.audit.length})
  </button>
  {auditOpen&&(detail.audit.length?<div className="foxa-live-scroll foxa-live-audit">
   <table><thead><tr><th>Čas</th><th>Akce</th><th>Provedl</th><th>Detail</th></tr></thead>
    <tbody>{detail.audit.map(entry=>{
     const row=formatVotingAudit(entry,auditVoters,auditMotions,auditActors);
     return <tr key={entry.id}>
      <td><time dateTime={entry.at}>{row.time}</time></td>
      <td><strong title={entry.action}>{row.action}</strong></td>
      <td title={entry.actor_id||undefined}>{row.actor}</td>
      <td>{row.voter&&<strong>{row.voter}</strong>}
       {row.description.map((line,index)=><div key={index}>{line}</div>)}
       {!row.voter&&!row.description.length&&"—"}
      </td>
     </tr>;
    })}</tbody>
   </table>
  </div>:<p>Auditní historie je zatím prázdná.</p>)}
 </section></>}
 {invite&&!paperMode&&<div className="foxa-live-overlay" role="dialog" aria-modal="true" aria-label="Individuální hlasovací přístup"><div className="foxa-live-dialog"><h2>Hlasovací přístup: {invite.name}</h2><p>Jednotka {invite.unit}. Před předáním ověř totožnost oprávněné osoby.</p><img src={invite.qr} alt="QR kód pro hlasování"/><input readOnly value={invite.url} onFocus={e=>e.target.select()}/><div className="foxa-live-row"><button onClick={()=>navigator.clipboard.writeText(invite.url)}>Kopírovat odkaz</button><button onClick={()=>setInvite(null)}>Zavřít</button></div><p className="foxa-live-hint">Kdokoli s odkazem může hlasovat za tento záznam. Odkaz neposílej neoprávněným osobám; novým vygenerováním se předchozí zneplatní.</p></div></div>}
 </main>;
}