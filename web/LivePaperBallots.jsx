import React, { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { jsPDF } from "jspdf";

const choices = ["PRO", "PROTI", "ZDRŽEL SE"];

function playScanBeep(context) {
  if (context?.state !== "running") return;
  const now = context.currentTime;
  const tone = context.createOscillator();
  const volume = context.createGain();
  tone.frequency.value = 1050;
  volume.gain.setValueAtTime(0, now);
  volume.gain.linearRampToValueAtTime(0.18, now + 0.01);
  volume.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
  tone.connect(volume).connect(context.destination);
  tone.onended = () => {
    tone.disconnect();
    volume.disconnect();
  };
  tone.start(now);
  tone.stop(now + 0.14);
}

export default function LivePaperBallots({ meeting, motion, voters, submit, refresh }) {
  const [choice, setChoice] = useState("");
  const [code, setCode] = useState("");
  const [camera, setCamera] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const dialog = useRef(null);
  const audio = useRef(null);
  const video = useRef(null);
  const input = useRef(null);
  const pending = useRef(false);
  const scan = useRef(null);

  scan.current = async value => {
    if (!value.trim() || !choice || !motion || pending.current) return;
    const scannerAudio = audio.current;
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
      if (result.status === "recorded") {
        try {
          playScanBeep(scannerAudio);
        } catch (error) {
          console.warn("FOXA scanner audio unavailable", error);
        }
        await refresh();
      }
    } catch (error) {
      setFeedback({ kind: "error", text: error.message });
    } finally {
      pending.current = false;
      setBusy(false);
      input.current?.focus();
    }
  };

  useEffect(() => {
    if (choice) input.current?.focus();
  }, [choice]);

  useEffect(() => {
    if (!camera) return;
    let stopped = false;
    let controls;
    let lastValue;
    let lastSeen = 0;
    const scanner = dialog.current;
    const preview = video.current;
    scanner.showModal();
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
      scanner.close();
      const context = audio.current;
      audio.current = null;
      if (context && context.state !== "closed") void context.close().catch(() => {});
      controls?.stop();
      preview.srcObject?.getTracks().forEach(track => track.stop());
    };
  }, [camera]);

  function openScanner() {
    // Safari and other mobile browsers require a user gesture to start audio.
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (Audio) {
      try {
        audio.current = new Audio();
        void audio.current.resume().catch(() => {});
      } catch (error) {
        console.warn("FOXA scanner audio unavailable", error);
      }
    }
    setCameraReady(false);
    setFeedback(null);
    setCamera(true);
  }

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
        <button type="button" disabled={!choice || busy} onClick={openScanner}>
          Skenovat kamerou
        </button>
      </form>
      {camera && <dialog ref={dialog} className="foxa-live-scanner" aria-labelledby="foxa-live-scanner-title"
        onCancel={event => { event.preventDefault(); setCamera(false); }}>
        <div className="foxa-live-scanner-content">
          <header className="foxa-live-scanner-header">
            <div>
              <h2 id="foxa-live-scanner-title">Čtečka hlasovacích lístků</h2>
              <p>Schránka <strong>{choice}</strong> · {motion.title}</p>
            </div>
            <button type="button" autoFocus onClick={() => setCamera(false)}>Zavřít</button>
          </header>
          <div className="foxa-live-scanner-preview">
            <video ref={video} autoPlay muted playsInline onPlaying={() => setCameraReady(true)}
              aria-label="Náhled kamery pro skenování lístků" />
            {cameraReady && <div className="foxa-live-scanner-frame" aria-hidden="true" />}
          </div>
          <p className="foxa-live-scanner-status" role={feedback?.kind === "error" && !busy ? "alert" : "status"}>
            {busy ? "Zapisuji hlas…" : feedback?.text || (cameraReady ? "Namiř kameru na čárový nebo QR kód." : "Spouštím kameru…")}
          </p>
        </div>
      </dialog>}
    </> : <p className="foxa-live-hint">Pro sčítání lístků nejdříve otevři hlasovací bod.</p>}
    {feedback && !camera && <p role={feedback.kind === "error" ? "alert" : "status"} className={`foxa-live-${feedback.kind}`}>{feedback.text}</p>}
  </section>;
}
