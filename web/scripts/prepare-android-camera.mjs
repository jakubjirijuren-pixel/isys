import { readFileSync, writeFileSync } from "node:fs";

if (process.env.CAPACITOR_PLATFORM_NAME === "android") {
  const path = new URL("../android/app/src/main/AndroidManifest.xml", import.meta.url);
  const manifest = readFileSync(path, "utf8");
  const action = '<action android:name="android.media.action.IMAGE_CAPTURE" />';
  if (!/android:name=["']android\.media\.action\.IMAGE_CAPTURE["']/.test(manifest)) {
    const intent = `        <intent>
            ${action}
        </intent>`;
    const updated = manifest.includes("</queries>")
      ? manifest.replace(/^[ \t]*<\/queries>/m, `${intent}\n    </queries>`)
      : manifest.replace("</manifest>", `    <queries>\n${intent}\n    </queries>\n</manifest>`);
    writeFileSync(path, updated);
  }
}
