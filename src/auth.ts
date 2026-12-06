interface CachedToken {
  token: string;
  expiresAt: number;
}

let cached: CachedToken | null = null;

export async function getAuthToken(): Promise<string> {
  const sessionId = process.env.TV_SESSION_ID;
  const sessionSign = process.env.TV_SESSION_SIGN;
  if (!sessionId) return "unauthorized_user_token";
  if (cached && cached.expiresAt > Date.now()) return cached.token;

  const cookie = `sessionid=${sessionId}${sessionSign ? `; sessionid_sign=${sessionSign}` : ""}`;
  const resp = await fetch("https://www.tradingview.com/", {
    headers: {
      Cookie: cookie,
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
    },
    redirect: "follow",
  });

  const html = await resp.text();
  const match = html.match(/"auth_token":"([^"]+)"/);
  if (!match) throw new Error("Failed to extract auth_token — session may be expired");

  const token = match[1];
  try {
    const payload = JSON.parse(atob(token.split(".")[1]));
    cached = { token, expiresAt: (payload.exp * 1000) - 60000 };
  } catch {
    cached = { token, expiresAt: Date.now() + 14 * 60 * 1000 };
  }
  return token;
}

function extractIlTemplate(result: any): string | undefined {
  const fromDefaults = result?.metaInfo?.defaults?.inputs?.text;
  if (typeof fromDefaults === "string" && fromDefaults.length > 0) return fromDefaults;
  const inputs = result?.metaInfo?.inputs;
  if (Array.isArray(inputs)) {
    const textInput = inputs.find((i: any) => i?.id === "text");
    if (textInput && typeof textInput.defval === "string" && textInput.defval.length > 0) return textInput.defval;
  }
  if (typeof result?.ilTemplate === "string" && result.ilTemplate.length > 0) return result.ilTemplate;
  return undefined;
}

let cvdCache: { inputs: Record<string, unknown>; fetchedAt: number } | null = null;
let cdvCache: { inputs: Record<string, unknown>; fetchedAt: number } | null = null;

/**
 * CVD = TradingView built-in "Cumulative Volume Delta" (STD;Cumulative%1Volume%1Delta v9.0)
 * Anchor: 12M (yearly cumulative — NOT daily reset)
 */
export async function getCVDInputs(): Promise<Record<string, unknown>> {
  if (!cvdCache || Date.now() - cvdCache.fetchedAt > 24 * 60 * 60 * 1000) {
    const sessionId = process.env.TV_SESSION_ID;
    const sessionSign = process.env.TV_SESSION_SIGN;
    if (!sessionId) throw new Error("TV_SESSION_ID required for CVD");

    const cookie = `sessionid=${sessionId}${sessionSign ? `; sessionid_sign=${sessionSign}` : ""}`;
    const url = "https://pine-facade.tradingview.com/pine-facade/translate/STD%3BCumulative%251Volume%251Delta/9.0";
    const resp = await fetch(url, { headers: { Cookie: cookie } });
    const data = (await resp.json()) as any;
    if (!data.success) throw new Error(`CVD fetch failed: ${data.message || JSON.stringify(data)}`);

    const mi = data.result.metaInfo;
    const ilText = extractIlTemplate(data.result);
    if (!ilText) throw new Error("CVD compiled script not found in response");

    const inputs: Record<string, unknown> = {
      text: ilText,
      pineId: mi.scriptIdPart,
      pineVersion: mi.pine.version,
    };
    for (const inp of mi.inputs) {
      if (["text", "pineId", "pineVersion", "pineFeatures"].includes(inp.id)) continue;
      if (inp.isHidden) continue;
      inputs[inp.id] = { v: inp.defval, f: !!inp.isFake, t: inp.type };
    }

    // Override anchor from "1D" to "12M" — we need cumulative across days,
    // not daily-reset values. With "1D" each bar is independent intraday delta.
    (inputs.in_0 as any).v = "12M";

    cvdCache = { inputs, fetchedAt: Date.now() };
  }
  return structuredClone(cvdCache.inputs);
}

/**
 * CDV = community script "Cumulative Delta Volume" (PUB;41Rc4hZyPoedSPSuMoAhAj6swEwwFDct v3.0)
 */
export async function getCDVInputs(): Promise<Record<string, unknown>> {
  if (!cdvCache || Date.now() - cdvCache.fetchedAt > 24 * 60 * 60 * 1000) {
    const sessionId = process.env.TV_SESSION_ID;
    const sessionSign = process.env.TV_SESSION_SIGN;
    if (!sessionId) throw new Error("TV_SESSION_ID required for CDV");

    const cookie = `sessionid=${sessionId}${sessionSign ? `; sessionid_sign=${sessionSign}` : ""}`;
    const url = "https://pine-facade.tradingview.com/pine-facade/translate/PUB%3B41Rc4hZyPoedSPSuMoAhAj6swEwwFDct/3.0";
    const resp = await fetch(url, { headers: { Cookie: cookie } });
    const data = (await resp.json()) as any;
    if (!data.success) throw new Error(`CDV fetch failed: ${data.message || JSON.stringify(data)}`);

    const mi = data.result.metaInfo;
    const ilText = extractIlTemplate(data.result);
    if (!ilText) throw new Error("CDV compiled script not found in response");

    const inputs: Record<string, unknown> = {
      text: ilText,
      pineId: mi.scriptIdPart,
      pineVersion: mi.pine.version,
    };
    for (const inp of mi.inputs) {
      if (["text", "pineId", "pineVersion", "pineFeatures"].includes(inp.id)) continue;
      if (inp.isHidden) continue;
      inputs[inp.id] = { v: inp.defval, f: !!inp.isFake, t: inp.type };
    }
    cdvCache = { inputs, fetchedAt: Date.now() };
  }
  return structuredClone(cdvCache.inputs);
}
