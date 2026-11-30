const maxUuid = (1n << 128n) - 1n;

export function ballotBarcode(voterId) {
  return "FXP" + BigInt("0x" + voterId.replaceAll("-", "")).toString().padStart(39, "0");
}

export function normalizePaperBallotCode(value) {
  const code = value.trim();
  if (!/^FXP\d{39}$/i.test(code)) return code;

  const number = BigInt(code.slice(3));
  if (number > maxUuid) return code;
  const hex = number.toString(16).padStart(32, "0");
  const id = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  return `FOXA-PAPER:${id}`;
}

