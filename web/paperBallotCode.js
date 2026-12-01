const maxUuid = (1n << 128n) - 1n;
const shortCodePattern = /^F\d{12}$/i;

function uuidBarcode(voterId) {
  return "FXP" + BigInt("0x" + voterId.replaceAll("-", "")).toString().padStart(39, "0");
}

function shortBallotCode(voterId) {
  const number = BigInt("0x" + voterId.replaceAll("-", ""));
  return "F" + (number % 1_000_000_000_000n).toString().padStart(12, "0");
}

export function paperBallotCodes(voters) {
  const byCode = new Map();
  const reserved = new Set();
  for (const voter of voters) {
    const code = shortBallotCode(voter.id);
    byCode.set(code, byCode.has(code) ? null : voter.id);
    const existing = String(voter.paper_code || voter.unit || "").trim();
    if (shortCodePattern.test(existing)) reserved.add(existing.toUpperCase());
  }

  return {
    print(voterId) {
      const code = shortBallotCode(voterId);
      return byCode.get(code) === voterId && !reserved.has(code) ? code : uuidBarcode(voterId);
    },
    scan(value) {
      const code = value.trim();
      const key = code.toUpperCase();
      if (shortCodePattern.test(code) && byCode.has(key)) {
        const voterId = byCode.get(key);
        if (!voterId || reserved.has(key)) throw new Error("Krátký kód nelze v této schůzi jednoznačně přiřadit. Zkontroluj lístek.");
        return `FOXA-PAPER:${voterId}`;
      }
      return normalizePaperBallotCode(code);
    },
  };
}

function normalizePaperBallotCode(code) {
  if (!/^FXP\d{39}$/i.test(code)) return code;

  const number = BigInt(code.slice(3));
  if (number > maxUuid) return code;
  const hex = number.toString(16).padStart(32, "0");
  const id = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  return `FOXA-PAPER:${id}`;
}
