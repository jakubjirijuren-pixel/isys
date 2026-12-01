const maxUuid = (1n << 128n) - 1n;
const generatedCodePattern = /^(?:\d{6}|F\d{12})$/i;

function voterCodes(voterId) {
  const number = BigInt("0x" + voterId.replaceAll("-", ""));
  return [
    (number % 1_000_000n).toString().padStart(6, "0"),
    "F" + (number % 1_000_000_000_000n).toString().padStart(12, "0"),
    "FXP" + number.toString().padStart(39, "0"),
  ];
}

export function paperBallotCodes(voters) {
  const byCode = new Map();
  const reserved = new Set();
  for (const voter of voters) {
    for (const code of voterCodes(voter.id).slice(0, 2)) {
      byCode.set(code, byCode.has(code) ? null : voter.id);
    }
    const existing = String(voter.paper_code || voter.unit || "").trim();
    if (generatedCodePattern.test(existing)) reserved.add(existing.toUpperCase());
  }

  return {
    print(voterId) {
      const [shortCode, previousCode, uuidCode] = voterCodes(voterId);
      return [shortCode, previousCode].find(code =>
        byCode.get(code) === voterId && !reserved.has(code)
      ) ?? uuidCode;
    },
    scan(value) {
      const code = value.trim();
      const key = code.toUpperCase();
      if (generatedCodePattern.test(code) && byCode.has(key)) {
        const voterId = byCode.get(key);
        if (!voterId || reserved.has(key)) {
          throw new Error("Krátký kód nelze v této schůzi jednoznačně přiřadit. Zkontroluj lístek.");
        }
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
