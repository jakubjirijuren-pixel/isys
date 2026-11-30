import React, { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { jsPDF } from "jspdf";

const choices = ["PRO", "PROTI", "ZDRŽEL SE"];

export default function LivePaperBallots({ meeting, motion, voters, submit, refresh }) {
  const [choice, setChoice] = useState("");
  const [code, setCode] = useState("");
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const video = useRef(null);
  const input = useRef(null);
  const pending = useRef(false);
  const scan = useRef(null);

  scan.current = async value => {
    if (!value.trim() || !choice || !motion || pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const result = await submit({ p_motion: motion.id, p_code: value, p_choice: choice });
      const messages = {
        recorded: `Jednotka ${result.unit}: zapsáno ${result.choice}.`,
        duplicate: `Jednotka ${result.unit}: hlas ${result.choice} už je započítán.`,
        conflict: `Jednotka ${result.unit}: evidován hlas ${result.choice}. Zkontroluj lístek.`,
      };
      setFeedback({ kind: result.status === "conflict" ? "error" : "notice", text: messages[result.status] });
      setCode("");
      if (result.status === "recorded") await refresh();
    } catch (error) {
      setFeedback({ kind: "error", text: error.message });
    } finally {
      pending.current = false;
      setBusy(false);
      input.current?.focus();
    }
  };

  useEffect(() => {
    if (choice && !camera) input.current?.focus();
  }, [choice, camera]);

  useEffect(() => {
    if (!camera) return;
    let stopped = false;
    let controls;
    let lastValue;
    let lastSeen = 0;
    const preview = video.current;
    async function start() {
      try {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        if (stopped) return;
        controls = await new BrowserMultiFormatReader().decodeFromConstraints(
          { audio: false, video: { facingMode: { ideal: "environment" } } },
          preview,
          result => {
            if (stopped || !result) return;
            const value = result.getText();
            const now = Date.now();
            const repeated = value === lastValue && now - lastSeen < 1200;
            if (repeated) {
              lastSeen = now;
            } else if (!pending.current) {
              lastValue = value;
              lastSeen = now;
              void scan.current(value);
            }
          },
        );
        if (stopped) controls.stop();
      } catch {
        if (stopped) return;
        setFeedback({ kind: "error", text: "Kameru se nepodařilo spustit. Zkontroluj povolení kamery nebo použij externí čtečku." });
        setCamera(false);
      }
    }
    void start();
    return () => {
      stopped = true;
      controls?.stop();
      preview.srcObject?.getTracks().forEach(track => track.stop());
    };
  }, [camera]);

  async function printTickets() {
    setPrinting(true);
    try {
      const pdf = new jsPDF();
      const ascii = value => String(value || "").normalize("NFD").replace(/\p{Diacritic}/gu, "");
      for (const [index, voter] of voters.entries()) {
        const slot = index % 24;
        if (index && slot === 0) pdf.addPage();
        if (slot === 0) {
          pdf.setFontSize(13);
          pdf.text(ascii(`Hlasovaci listky | ${meeting.title} | ${meeting.meeting_date}`).slice(0, 100), 10, 13);
        }
        const x = 10 + (slot % 3) * 64;
        const y = 19 + Math.floor(slot / 3) * 34;
        pdf.rect(x, y, 62, 32);
        const qr = await QRCode.toDataURL(`FOXA-PAPER:${voter.id}`, { width: 175, margin: 2 });
        pdf.addImage(qr, "PNG", x + 1, y + 3, 26, 26);
        pdf.setFontSize(9);
        pdf.text(pdf.splitTextToSize(ascii(`Jednotka ${voter.unit}`), 33).slice(0, 2), x + 27, y + 9);
        pdf.setFontSize(8);
        pdf.text(pdf.splitTextToSize(ascii(voter.owner_name), 33).slice(0, 3), x + 27, y + 19);
      }
      pdf.save(`FOXA-listky-${meeting.meeting_date}.pdf`);
    } catch (error) {
      setFeedback({ kind: "error", text: error.message });
    } finally {
      setPrinting(false);
    }
  }

  return <section className="foxa-live-panel">
    <h2>Papírové hlasovací lístky</h2>
    <p className="foxa-live-hint">Použij kód shodný s číslem jednotky, přiřaď vlastní kód v prezenční listině nebo vytiskni QR lístky z FOXA. Pro každý hlasovaný bod použij novou sadu lístků.</p>
    <button type="button" disabled={printing || !voters.length} onClick={printTickets}>
      {printing ? "Připravuji lístky…" : "Stáhnout QR lístky PDF"}
    </button>
    {motion ? <>
      <p><strong>Hlasovaný bod</strong> {motion.title}</p>
      <label>Schránka
        <select value={choice} disabled={busy || camera} onChange={event => {
          setChoice(event.target.value);
          setFeedback(null);
          setCode("");
        }}>
          <option value="">Vyber schránku</option>
          {choices.map(item => <option key={item}>{item}</option>)}
        </select>
      </label>
      <form className="foxa-live-row" onSubmit={event => { event.preventDefault(); void scan.current(code); }}>
        <label>Kód lístku
          <input ref={input} value={code} onChange={event => setCode(event.target.value)}
            disabled={!choice || camera} readOnly={busy} autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={250}
            placeholder="Načti čtečkou nebo zadej ručně" />
        </label>
        <button disabled={!choice || busy || !code.trim() || camera}>Zapsat kód</button>
        <button type="button" disabled={!choice || (busy && !camera)} onClick={() => setCamera(value => !value)}>
          {camera ? "Vypnout kameru" : "Skenovat kamerou"}
        </button>
      </form>
      {camera && <video className="foxa-live-scan-preview" ref={video} autoPlay muted playsInline aria-label="Náhled kamery pro skenování lístků" />}
    </> : <p className="foxa-live-hint">Pro sčítání lístků nejdříve otevři hlasovací bod.</p>}
    {feedback && <p role={feedback.kind === "error" ? "alert" : "status"} className={`foxa-live-${feedback.kind}`}>{feedback.text}</p>}
  </section>;
}
